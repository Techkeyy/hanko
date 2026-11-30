// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Hanko} from "../src/Hanko.sol";

/// Mock of the pqcKeyStatus precompile (0x...0a02). Storage lives at the etched address; the test configures it
/// by calling the address directly.
contract MockKeyStatus {
    mapping(address => bool) public registered;
    mapping(address => bool) public proven;

    function set(address account, bool registered_, bool proven_) external {
        registered[account] = registered_;
        proven[account] = proven_;
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        return (registered[account], 1, mockPubkey(account), proven[account]);
    }

    function mockPubkey(address account) public pure returns (bytes memory) {
        return abi.encodePacked("pk", account);
    }
}

/// Mock of the pqcVerify precompile (0x...0a01): a signature is valid only for exactly (pubkey, message).
contract MockVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        pure
        returns (bool)
    {
        return keccak256(signature) == keccak256(abi.encodePacked(keccak256(abi.encode(pubkey, message))));
    }
}

/// A precompile that fails outright.
contract RevertingPrecompile {
    fallback() external {
        revert("boom");
    }
}

contract HankoTest is Test {
    address constant KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    address constant VERIFY = 0x0000000000000000000000000000000000000a01;

    Hanko hanko;

    address creator = makeAddr("creator");
    address k1 = makeAddr("k1");
    address k2 = makeAddr("k2");
    address k3 = makeAddr("k3");
    address v1 = makeAddr("v1");
    address v2 = makeAddr("v2");
    address v3 = makeAddr("v3");
    address outsider = makeAddr("outsider");

    uint64 closesAt;
    uint64 constant WINDOW = 1 days;

    event BallotCast(
        uint256 indexed pollId, uint256 indexed ballotId, address indexed voter, bytes ciphertext, bytes[3] envelopes
    );
    event Reshared(uint256 indexed pollId, address indexed keyholder, bytes payload);
    event Finalized(uint256 indexed pollId, uint256[] totals, uint256 spoiled);
    event Disputed(uint256 indexed pollId);

    function setUp() public {
        vm.etch(KEY_STATUS, address(new MockKeyStatus()).code);
        vm.etch(VERIFY, address(new MockVerify()).code);
        address[6] memory proven = [k1, k2, k3, v1, v2, v3];
        for (uint256 i; i < proven.length; ++i) {
            MockKeyStatus(KEY_STATUS).set(proven[i], true, true);
        }
        hanko = new Hanko("qorechain-diana");
        closesAt = uint64(block.timestamp + 1 hours);
    }

    // ------------------------------------------------------------ helpers

    function _options() internal pure returns (string[] memory o) {
        o = new string[](3);
        o[0] = "Yes";
        o[1] = "No";
        o[2] = "Abstain";
    }

    function _keyholders() internal view returns (address[3] memory) {
        return [k1, k2, k3];
    }

    function _allowlist() internal view returns (address[] memory a) {
        a = new address[](3);
        a[0] = v1;
        a[1] = v2;
        a[2] = v3;
    }

    function _newPoll(address[] memory voters) internal returns (uint256) {
        vm.prank(creator);
        return hanko.createPoll("Fund the grant?", _options(), closesAt, WINDOW, _keyholders(), voters);
    }

    function _envelopes(uint256 seed) internal pure returns (bytes[3] memory e) {
        e[0] = abi.encodePacked("env0", seed);
        e[1] = abi.encodePacked("env1", seed);
        e[2] = abi.encodePacked("env2", seed);
    }

    /// What QoreX would produce: a signature that the mock accepts only for (account's key, exact message).
    function _sign(address account, bytes32 digest) internal view returns (bytes memory) {
        return abi.encodePacked(
            keccak256(abi.encode(MockKeyStatus(KEY_STATUS).mockPubkey(account), hanko.signArbitraryBytes(digest)))
        );
    }

    function _cast(address voter, uint256 pollId, bytes memory ct, uint256 seed) internal {
        bytes[3] memory env = _envelopes(seed);
        bytes32 digest = hanko.ballotDigest(pollId, voter, ct, env);
        bytes memory sig = _sign(voter, digest);
        vm.prank(voter);
        hanko.castBallot(pollId, ct, env, sig);
    }

    function _post(address kh, uint256 pollId, uint256[] memory totals, uint256 spoiled) internal {
        bytes32 digest = hanko.tallyDigest(pollId, totals, spoiled);
        bytes memory sig = _sign(kh, digest);
        vm.prank(kh);
        hanko.postTally(pollId, totals, spoiled, sig);
    }

    function _totals(uint256 a, uint256 b, uint256 c) internal pure returns (uint256[] memory t) {
        t = new uint256[](3);
        t[0] = a;
        t[1] = b;
        t[2] = c;
    }

    /// Poll with 3 voters having voted, then closed.
    function _closedPollWithThreeVotes() internal returns (uint256 pollId) {
        pollId = _newPoll(_allowlist());
        _cast(v1, pollId, "ct1", 1);
        _cast(v2, pollId, "ct2", 2);
        _cast(v3, pollId, "ct3", 3);
        vm.warp(closesAt);
    }

    // ------------------------------------------------------------ signArbitrary bytes

    function test_signArbitraryBytes_exact() public view {
        bytes32 digest = 0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef;
        bytes memory expected =
            bytes("qorechain-msg-v1|qorechain-diana|0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
        assertEq(hanko.signArbitraryBytes(digest), expected);
        assertEq(expected.length, 17 + 15 + 1 + 66);
    }

    function test_signArbitraryBytes_lowercaseHex() public view {
        bytes32 digest = 0xABCDEF00000000000000000000000000000000000000000000000000000000FF;
        assertEq(
            hanko.signArbitraryBytes(digest),
            bytes("qorechain-msg-v1|qorechain-diana|0xabcdef00000000000000000000000000000000000000000000000000000000ff")
        );
    }

    function test_constructor_rejectsBadChainId() public {
        vm.expectRevert(Hanko.InvalidChainId.selector);
        new Hanko("");
        vm.expectRevert(Hanko.InvalidChainId.selector);
        new Hanko("bad|id");
    }

    // ------------------------------------------------------------ createPoll

    function test_createPoll_ok() public {
        uint256 pollId = _newPoll(_allowlist());
        assertEq(pollId, 1);
        Hanko.Poll memory p = hanko.getPoll(pollId);
        assertEq(p.creator, creator);
        assertFalse(p.openPoll);
        assertEq(p.optionCount, 3);
        assertEq(p.closesAt, closesAt);
        assertEq(p.keyholders[1], k2);
        assertEq(p.contentHash, keccak256(abi.encode("Fund the grant?", _options())));
        assertTrue(hanko.allowed(pollId, v1));
        assertFalse(hanko.allowed(pollId, outsider));
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Open));
    }

    function test_createPoll_openPollWhenNoVoters() public {
        uint256 pollId = _newPoll(new address[](0));
        assertTrue(hanko.getPoll(pollId).openPoll);
    }

    function test_createPoll_optionCount() public {
        string[] memory one = new string[](1);
        one[0] = "only";
        vm.expectRevert(Hanko.BadOptionCount.selector);
        hanko.createPoll("q", one, closesAt, WINDOW, _keyholders(), new address[](0));

        string[] memory eleven = new string[](11);
        vm.expectRevert(Hanko.BadOptionCount.selector);
        hanko.createPoll("q", eleven, closesAt, WINDOW, _keyholders(), new address[](0));

        string[] memory ten = new string[](10);
        hanko.createPoll("q", ten, closesAt, WINDOW, _keyholders(), new address[](0));
    }

    function test_createPoll_closesInPast() public {
        vm.expectRevert(Hanko.ClosesInPast.selector);
        hanko.createPoll("q", _options(), uint64(block.timestamp), WINDOW, _keyholders(), new address[](0));
    }

    function test_createPoll_revealWindowBounds() public {
        vm.expectRevert(Hanko.BadRevealWindow.selector);
        hanko.createPoll("q", _options(), closesAt, 10 minutes - 1, _keyholders(), new address[](0));
        vm.expectRevert(Hanko.BadRevealWindow.selector);
        hanko.createPoll("q", _options(), closesAt, 7 days + 1, _keyholders(), new address[](0));
        hanko.createPoll("q", _options(), closesAt, 10 minutes, _keyholders(), new address[](0));
        hanko.createPoll("q", _options(), closesAt, 7 days, _keyholders(), new address[](0));
    }

    function test_createPoll_keyholdersDistinctNonZero() public {
        vm.expectRevert(Hanko.BadKeyholders.selector);
        hanko.createPoll("q", _options(), closesAt, WINDOW, [k1, k1, k3], new address[](0));
        vm.expectRevert(Hanko.BadKeyholders.selector);
        hanko.createPoll("q", _options(), closesAt, WINDOW, [k1, k2, k1], new address[](0));
        vm.expectRevert(Hanko.BadKeyholders.selector);
        hanko.createPoll("q", _options(), closesAt, WINDOW, [k1, k2, k2], new address[](0));
        vm.expectRevert(Hanko.BadKeyholders.selector);
        hanko.createPoll("q", _options(), closesAt, WINDOW, [k1, address(0), k3], new address[](0));
    }

    function test_createPoll_keyholderNeedsProvenKey() public {
        MockKeyStatus(KEY_STATUS).set(k2, true, false); // registered, possession not proven
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoProvenPqKey.selector, k2));
        hanko.createPoll("q", _options(), closesAt, WINDOW, _keyholders(), new address[](0));

        MockKeyStatus(KEY_STATUS).set(k2, false, false); // not registered
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoProvenPqKey.selector, k2));
        hanko.createPoll("q", _options(), closesAt, WINDOW, _keyholders(), new address[](0));
    }

    // ------------------------------------------------------------ precompile fail-closed

    function test_inactivePrecompile_createPoll_reverts() public {
        vm.etch(KEY_STATUS, ""); // no code: staticcall succeeds with empty data
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.createPoll("q", _options(), closesAt, WINDOW, _keyholders(), new address[](0));
    }

    function test_inactivePrecompile_keyStatus_castBallot_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(KEY_STATUS, "");
        bytes[3] memory env = _envelopes(1);
        vm.prank(v1);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, "ct", env, hex"01");
    }

    function test_inactivePrecompile_verify_castBallot_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(VERIFY, "");
        bytes[3] memory env = _envelopes(1);
        vm.prank(v1);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, "ct", env, hex"01");
    }

    function test_failingPrecompile_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(VERIFY, address(new RevertingPrecompile()).code);
        bytes[3] memory env = _envelopes(1);
        vm.prank(v1);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, "ct", env, hex"01");

        vm.etch(KEY_STATUS, address(new RevertingPrecompile()).code);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.createPoll("q", _options(), closesAt, WINDOW, _keyholders(), new address[](0));
    }

    // ------------------------------------------------------------ castBallot

    function test_castBallot_ok() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes32 digest = hanko.ballotDigest(pollId, v1, "ct1", env);
        bytes memory sig = _sign(v1, digest);

        vm.expectEmit(true, true, true, true);
        emit BallotCast(pollId, 1, v1, "ct1", env);
        vm.prank(v1);
        hanko.castBallot(pollId, "ct1", env, sig);

        assertEq(hanko.latestBallot(pollId, v1), 1);
        assertEq(hanko.getPoll(pollId).uniqueVoters, 1);
        (uint256 bPoll, address bVoter, bytes32 bDigest) = hanko.ballots(1);
        assertEq(bPoll, pollId);
        assertEq(bVoter, v1);
        assertEq(bDigest, digest);
    }

    function test_castBallot_openPollAnyProvenKey() public {
        uint256 pollId = _newPoll(new address[](0));
        _cast(v1, pollId, "ct", 1);
        assertEq(hanko.getPoll(pollId).uniqueVoters, 1);
    }

    function test_castBallot_openPollNoProvenKeyRefused() public {
        uint256 pollId = _newPoll(new address[](0));
        bytes[3] memory env = _envelopes(1);
        vm.prank(outsider);
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoProvenPqKey.selector, outsider));
        hanko.castBallot(pollId, "ct", env, hex"01");
    }

    function test_castBallot_afterCloseRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sig = _sign(v1, hanko.ballotDigest(pollId, v1, "ct", env));
        vm.warp(closesAt);
        vm.prank(v1);
        vm.expectRevert(Hanko.PollClosed.selector);
        hanko.castBallot(pollId, "ct", env, sig);
    }

    function test_castBallot_lastSecondOk() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.warp(closesAt - 1);
        _cast(v1, pollId, "ct", 1);
    }

    function test_castBallot_ineligibleRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        MockKeyStatus(KEY_STATUS).set(outsider, true, true); // has a proven key but is not on the list
        bytes[3] memory env = _envelopes(1);
        bytes memory sig = _sign(outsider, hanko.ballotDigest(pollId, outsider, "ct", env));
        vm.prank(outsider);
        vm.expectRevert(Hanko.NotEligible.selector);
        hanko.castBallot(pollId, "ct", env, sig);
    }

    function test_castBallot_noProvenKeyRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        MockKeyStatus(KEY_STATUS).set(v1, true, false);
        bytes[3] memory env = _envelopes(1);
        vm.prank(v1);
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoProvenPqKey.selector, v1));
        hanko.castBallot(pollId, "ct", env, hex"01");

        MockKeyStatus(KEY_STATUS).set(v1, false, false);
        vm.prank(v1);
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoProvenPqKey.selector, v1));
        hanko.castBallot(pollId, "ct", env, hex"01");
    }

    function test_castBallot_badSigRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        vm.prank(v1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, "ct", env, hex"deadbeef");
    }

    function test_castBallot_sigOverOtherCiphertextRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sig = _sign(v1, hanko.ballotDigest(pollId, v1, "ct-signed", env));
        vm.prank(v1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, "ct-tampered", env, sig);
    }

    function test_castBallot_replayAcrossPollsRefused() public {
        uint256 pollA = _newPoll(_allowlist());
        uint256 pollB = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sigForA = _sign(v1, hanko.ballotDigest(pollA, v1, "ct", env));
        vm.prank(v1);
        hanko.castBallot(pollA, "ct", env, sigForA);
        vm.prank(v1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollB, "ct", env, sigForA);
    }

    function test_castBallot_replayByOtherVoterRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sigOfV1 = _sign(v1, hanko.ballotDigest(pollId, v1, "ct", env));
        vm.prank(v2);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, "ct", env, sigOfV1);
    }

    function test_castBallot_sigOverTallyDigestRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory wrong = _sign(v1, hanko.tallyDigest(pollId, _totals(1, 0, 0), 0));
        vm.prank(v1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, "ct", env, wrong);
    }

    function test_castBallot_sizeLimits() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);

        vm.prank(v1);
        vm.expectRevert(Hanko.BadCiphertextSize.selector);
        hanko.castBallot(pollId, "", env, hex"01");

        vm.prank(v1);
        vm.expectRevert(Hanko.BadCiphertextSize.selector);
        hanko.castBallot(pollId, new bytes(2049), env, hex"01");

        env[1] = "";
        vm.prank(v1);
        vm.expectRevert(Hanko.BadEnvelopeSize.selector);
        hanko.castBallot(pollId, "ct", env, hex"01");

        env[1] = new bytes(4097);
        vm.prank(v1);
        vm.expectRevert(Hanko.BadEnvelopeSize.selector);
        hanko.castBallot(pollId, "ct", env, hex"01");

        // maximum sizes are accepted
        env[1] = new bytes(4096);
        _castWith(v1, pollId, new bytes(2048), env);
    }

    function _castWith(address voter, uint256 pollId, bytes memory ct, bytes[3] memory env) internal {
        bytes memory sig = _sign(voter, hanko.ballotDigest(pollId, voter, ct, env));
        vm.prank(voter);
        hanko.castBallot(pollId, ct, env, sig);
    }

    function test_castBallot_unknownPoll() public {
        bytes[3] memory env = _envelopes(1);
        vm.prank(v1);
        vm.expectRevert(Hanko.UnknownPoll.selector);
        hanko.castBallot(99, "ct", env, hex"01");
    }

    function test_revote_replacesAndKeepsUniqueVoters() public {
        uint256 pollId = _newPoll(_allowlist());
        _cast(v1, pollId, "first", 1);
        assertEq(hanko.latestBallot(pollId, v1), 1);
        _cast(v2, pollId, "other", 2);
        _cast(v1, pollId, "second", 3);
        assertEq(hanko.latestBallot(pollId, v1), 3);
        assertEq(hanko.latestBallot(pollId, v2), 2);
        assertEq(hanko.getPoll(pollId).uniqueVoters, 2);
        assertEq(hanko.ballotCount(), 3);
    }

    // ------------------------------------------------------------ postReshares

    function test_postReshares_ok() public {
        uint256 pollId = _closedPollWithThreeVotes();
        vm.expectEmit(true, true, false, true);
        emit Reshared(pollId, k1, hex"c0ffee");
        vm.prank(k1);
        hanko.postReshares(pollId, hex"c0ffee");
    }

    function test_postReshares_guards() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.prank(k1);
        vm.expectRevert(Hanko.PollNotClosed.selector);
        hanko.postReshares(pollId, hex"01");

        vm.warp(closesAt);
        vm.prank(outsider);
        vm.expectRevert(Hanko.NotKeyholder.selector);
        hanko.postReshares(pollId, hex"01");

        vm.prank(k1);
        vm.expectRevert(Hanko.PayloadTooLarge.selector);
        hanko.postReshares(pollId, new bytes(64 * 1024 + 1));
        vm.prank(k1);
        hanko.postReshares(pollId, new bytes(64 * 1024));

        vm.warp(closesAt + WINDOW);
        vm.prank(k1);
        vm.expectRevert(Hanko.RevealOver.selector);
        hanko.postReshares(pollId, hex"01");
    }

    // ------------------------------------------------------------ postTally

    function test_tally_happyPath_finalizesOnTwoMatching() public {
        uint256 pollId = _closedPollWithThreeVotes();
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Counting));

        _post(k1, pollId, _totals(2, 1, 0), 0);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Counting));
        assertTrue(hanko.tallyPosted(pollId, k1));
        assertFalse(hanko.tallyPosted(pollId, k2));

        uint256[] memory totals = _totals(2, 1, 0);
        vm.expectEmit(true, false, false, true);
        emit Finalized(pollId, totals, 0);
        _post(k3, pollId, totals, 0);

        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Finalized));
        (bool fin, uint256[] memory t, uint256 spoiled) = hanko.getResult(pollId);
        assertTrue(fin);
        assertEq(t, totals);
        assertEq(spoiled, 0);
    }

    function test_tally_withSpoiled() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(1, 1, 0), 1);
        _post(k2, pollId, _totals(1, 1, 0), 1);
        (, uint256[] memory t, uint256 spoiled) = hanko.getResult(pollId);
        assertEq(t[0], 1);
        assertEq(spoiled, 1);
    }

    function test_tally_disputedThenThirdResolves() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(2, 1, 0), 0);

        vm.expectEmit(true, false, false, false);
        emit Disputed(pollId);
        _post(k2, pollId, _totals(1, 2, 0), 0);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Disputed));

        // the digests let the UI show who disagrees
        assertTrue(hanko.tallyDigestOf(pollId, k1) != hanko.tallyDigestOf(pollId, k2));

        _post(k3, pollId, _totals(1, 2, 0), 0);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Finalized));
        (, uint256[] memory t,) = hanko.getResult(pollId);
        assertEq(t[0], 1);
        assertEq(t[1], 2);
    }

    function test_tally_threeWayDisputeStaysDisputedThenCouldNotCount() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(3, 0, 0), 0);
        _post(k2, pollId, _totals(0, 3, 0), 0);
        _post(k3, pollId, _totals(0, 0, 3), 0);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Disputed));
        vm.warp(closesAt + WINDOW);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.CouldNotCount));
    }

    function test_tally_couldNotCountAfterDeadline() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(2, 1, 0), 0); // only one post
        vm.warp(closesAt + WINDOW - 1);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Counting));
        vm.warp(closesAt + WINDOW);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.CouldNotCount));

        // too late to post
        bytes memory sig = _sign(k2, hanko.tallyDigest(pollId, _totals(2, 1, 0), 0));
        vm.prank(k2);
        vm.expectRevert(Hanko.RevealOver.selector);
        hanko.postTally(pollId, _totals(2, 1, 0), 0, sig);
    }

    function test_tally_noBallotsCouldNotCount() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.warp(closesAt + WINDOW);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.CouldNotCount));
    }

    function test_tally_zeroVotersFinalizesWithZeros() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.warp(closesAt);
        _post(k1, pollId, _totals(0, 0, 0), 0);
        _post(k2, pollId, _totals(0, 0, 0), 0);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Finalized));
    }

    function test_tally_sumMismatchRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        // drops a ballot
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, _totals(1, 1, 0), 0));
        vm.prank(k1);
        vm.expectRevert(abi.encodeWithSelector(Hanko.TotalMismatch.selector, 2, 3));
        hanko.postTally(pollId, _totals(1, 1, 0), 0, sig);

        // invents a ballot
        sig = _sign(k1, hanko.tallyDigest(pollId, _totals(2, 1, 1), 0));
        vm.prank(k1);
        vm.expectRevert(abi.encodeWithSelector(Hanko.TotalMismatch.selector, 4, 3));
        hanko.postTally(pollId, _totals(2, 1, 1), 0, sig);
    }

    function test_tally_sumUsesUniqueVotersNotBallotCount() public {
        uint256 pollId = _newPoll(_allowlist());
        _cast(v1, pollId, "a", 1);
        _cast(v1, pollId, "b", 2); // re-vote: 2 ballots, 1 voter
        vm.warp(closesAt);
        _post(k1, pollId, _totals(1, 0, 0), 0);
        _post(k2, pollId, _totals(1, 0, 0), 0);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Finalized));
    }

    function test_tally_wrongLengthRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        uint256[] memory two = new uint256[](2);
        two[0] = 3;
        vm.prank(k1);
        vm.expectRevert(Hanko.BadTotalsLength.selector);
        hanko.postTally(pollId, two, 0, hex"01");
    }

    function test_tally_nonKeyholderRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        MockKeyStatus(KEY_STATUS).set(outsider, true, true);
        bytes memory sig = _sign(outsider, hanko.tallyDigest(pollId, _totals(2, 1, 0), 0));
        vm.prank(outsider);
        vm.expectRevert(Hanko.NotKeyholder.selector);
        hanko.postTally(pollId, _totals(2, 1, 0), 0, sig);
    }

    function test_tally_doublePostRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(2, 1, 0), 0);
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, _totals(2, 1, 0), 0));
        vm.prank(k1);
        vm.expectRevert(Hanko.AlreadyPosted.selector);
        hanko.postTally(pollId, _totals(2, 1, 0), 0, sig);
    }

    function test_tally_afterFinalizeRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(2, 1, 0), 0);
        _post(k2, pollId, _totals(2, 1, 0), 0);
        bytes memory sig = _sign(k3, hanko.tallyDigest(pollId, _totals(0, 3, 0), 0));
        vm.prank(k3);
        vm.expectRevert(Hanko.AlreadyFinalized.selector);
        hanko.postTally(pollId, _totals(0, 3, 0), 0, sig);
    }

    function test_tally_beforeCloseRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        _cast(v1, pollId, "ct", 1);
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, _totals(1, 0, 0), 0));
        vm.prank(k1);
        vm.expectRevert(Hanko.PollNotClosed.selector);
        hanko.postTally(pollId, _totals(1, 0, 0), 0, sig);
    }

    function test_tally_badSigRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        vm.prank(k1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollId, _totals(2, 1, 0), 0, hex"deadbeef");
    }

    function test_tally_sigOverOtherTotalsRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        // k1 signed (3,0,0) but submits (2,1,0)
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, _totals(3, 0, 0), 0));
        vm.prank(k1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollId, _totals(2, 1, 0), 0, sig);
    }

    function test_tally_replayAcrossPollsRefused() public {
        uint256 pollA = _closedPollWithThreeVotes();
        // second poll with the same voters and the same counts
        vm.warp(1);
        closesAt = uint64(block.timestamp + 1 hours);
        uint256 pollB = _newPoll(_allowlist());
        _cast(v1, pollB, "x", 1);
        _cast(v2, pollB, "y", 2);
        _cast(v3, pollB, "z", 3);
        vm.warp(closesAt);

        bytes memory sigForA = _sign(k1, hanko.tallyDigest(pollA, _totals(2, 1, 0), 0));
        vm.prank(k1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollB, _totals(2, 1, 0), 0, sigForA);
    }

    function test_tally_sigOverBallotDigestRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        bytes memory wrong = _sign(k1, hanko.ballotDigest(pollId, k1, "ct", _envelopes(1)));
        vm.prank(k1);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollId, _totals(2, 1, 0), 0, wrong);
    }

    function test_tally_keyholderWithoutProvenKeyRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        MockKeyStatus(KEY_STATUS).set(k1, true, false);
        vm.prank(k1);
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoProvenPqKey.selector, k1));
        hanko.postTally(pollId, _totals(2, 1, 0), 0, hex"01");
    }

    function test_views_unknownPoll() public {
        vm.expectRevert(Hanko.UnknownPoll.selector);
        hanko.status(1);
        vm.expectRevert(Hanko.UnknownPoll.selector);
        hanko.getPoll(1);
    }
}
