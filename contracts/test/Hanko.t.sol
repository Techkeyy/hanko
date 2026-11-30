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

/// A precompile that answers success with a 32-byte word only (too short for pqcKeyStatus).
contract ShortPrecompile {
    fallback() external {
        assembly {
            mstore(0, 1)
            return(0, 32)
        }
    }
}

/// A precompile that answers success with 64 bytes (not a single bool word).
contract WideReturnPrecompile {
    fallback() external {
        assembly {
            mstore(0, 1)
            return(0, 64)
        }
    }
}

/// A precompile that answers success with 256 bytes of 0xff garbage.
contract GarbageLongPrecompile {
    fallback() external {
        assembly {
            for { let i := 0 } lt(i, 256) { i := add(i, 32) } { mstore(i, not(0)) }
            return(0, 256)
        }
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
    address relayer = makeAddr("relayer");

    uint64 closesAt;
    uint64 constant WINDOW = 1 days;

    event BallotCast(
        uint256 indexed pollId, uint256 indexed ballotId, address indexed voter, bytes ciphertext, bytes[3] envelopes
    );
    event Reshared(uint256 indexed pollId, address indexed keyholder, bytes payload);
    event KemKeyRegistered(address indexed account, bytes kemPublicKey);
    event Finalized(uint256 indexed pollId, uint256[] totals, uint256 spoiled);
    event Disputed(uint256 indexed pollId);

    function setUp() public {
        vm.etch(KEY_STATUS, address(new MockKeyStatus()).code);
        vm.etch(VERIFY, address(new MockVerify()).code);
        address[7] memory registered = [creator, k1, k2, k3, v1, v2, v3];
        for (uint256 i; i < registered.length; ++i) {
            MockKeyStatus(KEY_STATUS).set(registered[i], true, true);
        }
        hanko = new Hanko("qorechain-diana");
        _registerKem(k1, 1);
        _registerKem(k2, 2);
        _registerKem(k3, 3);
        closesAt = uint64(block.timestamp + 1 hours);
    }

    // ------------------------------------------------------------ helpers

    function _kemKey(uint8 seed) internal pure returns (bytes memory k) {
        k = new bytes(1568);
        k[0] = bytes1(seed);
        k[1567] = bytes1(seed);
    }

    /// Registered by a relayer on the account's behalf (nothing depends on msg.sender).
    function _registerKem(address who, uint8 seed) internal {
        bytes memory key = _kemKey(seed);
        bytes memory sig = _sign(who, hanko.kemKeyDigest(who, key));
        vm.prank(relayer);
        hanko.registerKemKey(who, key, sig);
    }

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

    /// What QoreX would produce: a signature that the mock accepts only for (account's key, exact message).
    function _sign(address account, bytes32 digest) internal view returns (bytes memory) {
        return abi.encodePacked(
            keccak256(abi.encode(MockKeyStatus(KEY_STATUS).mockPubkey(account), hanko.signArbitraryBytes(digest)))
        );
    }

    function _pollSig(address who, address[] memory voters) internal view returns (bytes memory) {
        return _sign(who, hanko.pollDigest(who, "Fund the grant?", _options(), closesAt, WINDOW, _keyholders(), voters));
    }

    function _newPoll(address[] memory voters) internal returns (uint256) {
        bytes memory sig = _pollSig(creator, voters);
        vm.prank(relayer);
        return hanko.createPoll(creator, "Fund the grant?", _options(), closesAt, WINDOW, _keyholders(), voters, sig);
    }

    function _envelopes(uint256 seed) internal pure returns (bytes[3] memory e) {
        e[0] = abi.encodePacked("env0", seed);
        e[1] = abi.encodePacked("env1", seed);
        e[2] = abi.encodePacked("env2", seed);
    }

    function _cast(address voter, uint256 pollId, bytes memory ct, uint256 seed) internal {
        _castWith(voter, pollId, ct, _envelopes(seed));
    }

    /// Submitted by a relayer: the voter never sends a tx.
    function _castWith(address voter, uint256 pollId, bytes memory ct, bytes[3] memory env) internal {
        bytes memory sig = _sign(voter, hanko.ballotDigest(pollId, voter, ct, env));
        vm.prank(relayer);
        hanko.castBallot(pollId, voter, ct, env, sig);
    }

    function _post(address kh, uint256 pollId, uint256[] memory totals, uint256 spoiled) internal {
        bytes memory sig = _sign(kh, hanko.tallyDigest(pollId, kh, totals, spoiled));
        vm.prank(relayer);
        hanko.postTally(pollId, kh, totals, spoiled, sig);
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

    function _createRaw(address who, address[3] memory kh, uint64 closes, uint64 window, string[] memory opts)
        internal
    {
        vm.prank(relayer);
        hanko.createPoll(who, "q", opts, closes, window, kh, new address[](0), hex"01");
    }

    // ------------------------------------------------------------ signArbitrary bytes

    function test_signArbitraryBytes_exact() public view {
        bytes32 digest = 0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef;
        bytes memory expected = bytes(
            "qorechain-msg-v1|qorechain-diana|0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        );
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
        assertEq(hanko.creatorNonce(creator), 1);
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
        _createRaw(creator, _keyholders(), closesAt, WINDOW, one);

        vm.expectRevert(Hanko.BadOptionCount.selector);
        _createRaw(creator, _keyholders(), closesAt, WINDOW, new string[](11));

        // ten options pass validation (and then fail only on the dummy signature)
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        _createRaw(creator, _keyholders(), closesAt, WINDOW, new string[](10));
    }

    function test_createPoll_closesInPast() public {
        vm.expectRevert(Hanko.ClosesInPast.selector);
        _createRaw(creator, _keyholders(), uint64(block.timestamp), WINDOW, _options());
    }

    function test_createPoll_revealWindowBounds() public {
        vm.expectRevert(Hanko.BadRevealWindow.selector);
        _createRaw(creator, _keyholders(), closesAt, 10 minutes - 1, _options());
        vm.expectRevert(Hanko.BadRevealWindow.selector);
        _createRaw(creator, _keyholders(), closesAt, 7 days + 1, _options());
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        _createRaw(creator, _keyholders(), closesAt, 10 minutes, _options());
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        _createRaw(creator, _keyholders(), closesAt, 7 days, _options());
    }

    function test_createPoll_keyholdersDistinctNonZero() public {
        vm.expectRevert(Hanko.BadKeyholders.selector);
        _createRaw(creator, [k1, k1, k3], closesAt, WINDOW, _options());
        vm.expectRevert(Hanko.BadKeyholders.selector);
        _createRaw(creator, [k1, k2, k1], closesAt, WINDOW, _options());
        vm.expectRevert(Hanko.BadKeyholders.selector);
        _createRaw(creator, [k1, k2, k2], closesAt, WINDOW, _options());
        vm.expectRevert(Hanko.BadKeyholders.selector);
        _createRaw(creator, [k1, address(0), k3], closesAt, WINDOW, _options());
    }

    function test_createPoll_keyholderNeedsKemKey() public {
        address nokey = makeAddr("nokey");
        MockKeyStatus(KEY_STATUS).set(nokey, true, true); // has a PQ key but no Hanko KEM key
        vm.expectRevert(abi.encodeWithSelector(Hanko.KeyholderWithoutKemKey.selector, nokey));
        _createRaw(creator, [k1, nokey, k3], closesAt, WINDOW, _options());
    }

    function test_createPoll_badSigRefused() public {
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        _createRaw(creator, _keyholders(), closesAt, WINDOW, _options());
    }

    function test_createPoll_creatorWithoutPqKeyRefused() public {
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoPqKey.selector, outsider));
        _createRaw(outsider, _keyholders(), closesAt, WINDOW, _options());
    }

    function test_createPoll_replayAfterNonceRefused() public {
        address[] memory voters = _allowlist();
        bytes memory sig = _pollSig(creator, voters);
        vm.prank(relayer);
        hanko.createPoll(creator, "Fund the grant?", _options(), closesAt, WINDOW, _keyholders(), voters, sig);
        vm.prank(relayer);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.createPoll(creator, "Fund the grant?", _options(), closesAt, WINDOW, _keyholders(), voters, sig);
        // a fresh signature at the new nonce works
        assertEq(_newPoll(voters), 2);
    }

    function test_createPoll_signedContentIsBound() public {
        address[] memory voters = _allowlist();
        bytes memory sig = _pollSig(creator, voters);
        // a different voter list
        vm.prank(relayer);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.createPoll(creator, "Fund the grant?", _options(), closesAt, WINDOW, _keyholders(), new address[](0), sig);
        // a different question
        vm.prank(relayer);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.createPoll(creator, "Other?", _options(), closesAt, WINDOW, _keyholders(), voters, sig);
    }

    function test_createPoll_actorSwappedRefused() public {
        // creator's signature, but the actor param names someone else
        bytes memory sig = _pollSig(creator, new address[](0));
        vm.prank(relayer);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.createPoll(v1, "Fund the grant?", _options(), closesAt, WINDOW, _keyholders(), new address[](0), sig);
    }

    // ------------------------------------------------------------ KEM registry

    function test_registerKem_ok_relayerSubmits() public {
        address kh = makeAddr("kh");
        MockKeyStatus(KEY_STATUS).set(kh, true, false); // possessionProven false is fine
        bytes memory key = _kemKey(9);
        bytes memory sig = _sign(kh, hanko.kemKeyDigest(kh, key));
        vm.expectEmit(true, false, false, true);
        emit KemKeyRegistered(kh, key);
        vm.prank(relayer);
        hanko.registerKemKey(kh, key, sig);
        assertEq(hanko.kemKeyOf(kh), key);
    }

    function test_registerKem_wrongLength() public {
        vm.expectRevert(Hanko.BadKemKeyLength.selector);
        hanko.registerKemKey(k1, new bytes(1567), hex"01");
        vm.expectRevert(Hanko.BadKemKeyLength.selector);
        hanko.registerKemKey(k1, new bytes(1569), hex"01");
    }

    function test_registerKem_badSig() public {
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.registerKemKey(k1, _kemKey(5), hex"deadbeef");
    }

    function test_registerKem_unregisteredAccount() public {
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoPqKey.selector, outsider));
        hanko.registerKemKey(outsider, _kemKey(5), hex"01");
    }

    function test_registerKem_actorSwappedRefused() public {
        bytes memory key = _kemKey(5);
        bytes memory sigOfK1 = _sign(k1, hanko.kemKeyDigest(k1, key));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.registerKemKey(k2, key, sigOfK1);
    }

    function test_registerKem_sigOverOtherKeyRefused() public {
        bytes memory sig = _sign(k1, hanko.kemKeyDigest(k1, _kemKey(5)));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.registerKemKey(k1, _kemKey(6), sig);
    }

    function test_registerKem_rotationKeepsPollSnapshot() public {
        uint256 pollId = _newPoll(_allowlist());
        _registerKem(k1, 77); // rotate after the poll exists
        assertEq(hanko.kemKeyOf(k1), _kemKey(77));
        bytes[3] memory snap = hanko.getPollKemKeys(pollId);
        assertEq(snap[0], _kemKey(1));
        assertEq(snap[1], _kemKey(2));
        assertEq(snap[2], _kemKey(3));
        // a new poll sees the rotated key
        closesAt += 1;
        assertEq(hanko.getPollKemKeys(_newPoll(_allowlist()))[0], _kemKey(77));
    }

    // ------------------------------------------------------------ precompile fail-closed

    function test_inactivePrecompile_registerKem_reverts() public {
        vm.etch(KEY_STATUS, ""); // no code: staticcall succeeds with empty data
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.registerKemKey(k1, _kemKey(5), hex"01");
    }

    function test_inactivePrecompile_keyStatus_castBallot_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(KEY_STATUS, "");
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"01");
    }

    function test_inactivePrecompile_verify_castBallot_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(VERIFY, "");
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"01");
    }

    function test_shortReturn_keyStatus_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(KEY_STATUS, address(new ShortPrecompile()).code);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"01");
    }

    function test_wrongSizeReturn_verify_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(VERIFY, address(new WideReturnPrecompile()).code);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"01");
    }

    function test_failingPrecompile_reverts() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(VERIFY, address(new RevertingPrecompile()).code);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"01");

        vm.etch(KEY_STATUS, address(new RevertingPrecompile()).code);
        vm.expectRevert(Hanko.PrecompileUnavailable.selector);
        hanko.registerKemKey(k1, _kemKey(5), hex"01");
    }

    // ------------------------------------------------------------ castBallot

    function test_castBallot_ok() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes32 digest = hanko.ballotDigest(pollId, v1, "ct1", env);
        bytes memory sig = _sign(v1, digest);

        vm.expectEmit(true, true, true, true);
        emit BallotCast(pollId, 1, v1, "ct1", env);
        vm.prank(relayer); // a relayer submits; the voter sends nothing
        hanko.castBallot(pollId, v1, "ct1", env, sig);

        assertEq(hanko.latestBallot(pollId, v1), 1);
        assertEq(hanko.getPoll(pollId).uniqueVoters, 1);
        (uint256 bPoll, address bVoter, bytes32 bDigest) = hanko.ballots(1);
        assertEq(bPoll, pollId);
        assertEq(bVoter, v1);
        assertEq(bDigest, digest);
    }

    function test_castBallot_openPollAnyRegisteredKey() public {
        uint256 pollId = _newPoll(new address[](0));
        _cast(v1, pollId, "ct", 1);
        assertEq(hanko.getPoll(pollId).uniqueVoters, 1);
    }

    function test_castBallot_openPollNoKeyRefused() public {
        uint256 pollId = _newPoll(new address[](0));
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoPqKey.selector, outsider));
        hanko.castBallot(pollId, outsider, "ct", _envelopes(1), hex"01");
    }

    function test_castBallot_afterCloseRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sig = _sign(v1, hanko.ballotDigest(pollId, v1, "ct", env));
        vm.warp(closesAt);
        vm.expectRevert(Hanko.PollClosed.selector);
        hanko.castBallot(pollId, v1, "ct", env, sig);
    }

    function test_castBallot_lastSecondOk() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.warp(closesAt - 1);
        _cast(v1, pollId, "ct", 1);
    }

    function test_castBallot_ineligibleRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        MockKeyStatus(KEY_STATUS).set(outsider, true, true); // has a PQ key but is not on the list
        bytes[3] memory env = _envelopes(1);
        bytes memory sig = _sign(outsider, hanko.ballotDigest(pollId, outsider, "ct", env));
        vm.expectRevert(Hanko.NotEligible.selector);
        hanko.castBallot(pollId, outsider, "ct", env, sig);
    }

    function test_castBallot_noRegisteredKeyRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        MockKeyStatus(KEY_STATUS).set(v1, false, false);
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoPqKey.selector, v1));
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"01");
    }

    function test_castBallot_registeredButNotProven_validSigCanVote() public {
        uint256 pollId = _newPoll(_allowlist());
        MockKeyStatus(KEY_STATUS).set(v1, true, false);
        _cast(v1, pollId, "ct", 1);
        assertEq(hanko.getPoll(pollId).uniqueVoters, 1);
    }

    function test_castBallot_badSigRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"deadbeef");
    }

    function test_castBallot_sigOverOtherCiphertextRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sig = _sign(v1, hanko.ballotDigest(pollId, v1, "ct-signed", env));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, v1, "ct-tampered", env, sig);
    }

    function test_castBallot_replayAcrossPollsRefused() public {
        uint256 pollA = _newPoll(_allowlist());
        closesAt += 1;
        uint256 pollB = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sigForA = _sign(v1, hanko.ballotDigest(pollA, v1, "ct", env));
        hanko.castBallot(pollA, v1, "ct", env, sigForA);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollB, v1, "ct", env, sigForA);
    }

    function test_castBallot_actorSwappedRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sigOfV1 = _sign(v1, hanko.ballotDigest(pollId, v1, "ct", env));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, v2, "ct", env, sigOfV1);
    }

    function test_castBallot_sameSignedBallotTwiceRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);
        bytes memory sig = _sign(v1, hanko.ballotDigest(pollId, v1, "ct", env));
        hanko.castBallot(pollId, v1, "ct", env, sig);
        // the digest is bound to the voter's ballot nonce, so the replay no longer matches the signature
        vm.prank(relayer);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, v1, "ct", env, sig);
        assertEq(hanko.ballotCount(), 1);
    }

    function test_castBallot_sigOverTallyDigestRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes memory wrong = _sign(v1, hanko.tallyDigest(pollId, v1, _totals(1, 0, 0), 0));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), wrong);
    }

    function test_castBallot_sizeLimits() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory env = _envelopes(1);

        vm.expectRevert(Hanko.BadCiphertextSize.selector);
        hanko.castBallot(pollId, v1, "", env, hex"01");

        vm.expectRevert(Hanko.BadCiphertextSize.selector);
        hanko.castBallot(pollId, v1, new bytes(2049), env, hex"01");

        env[1] = "";
        vm.expectRevert(Hanko.BadEnvelopeSize.selector);
        hanko.castBallot(pollId, v1, "ct", env, hex"01");

        env[1] = new bytes(4097);
        vm.expectRevert(Hanko.BadEnvelopeSize.selector);
        hanko.castBallot(pollId, v1, "ct", env, hex"01");

        // maximum sizes are accepted
        env[1] = new bytes(4096);
        _castWith(v1, pollId, new bytes(2048), env);
    }

    function test_castBallot_unknownPoll() public {
        vm.expectRevert(Hanko.UnknownPoll.selector);
        hanko.castBallot(99, v1, "ct", _envelopes(1), hex"01");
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

    function _reshare(address kh, uint256 pollId, bytes memory payload) internal {
        bytes memory sig = _sign(kh, hanko.reshareDigest(pollId, kh, payload));
        vm.prank(relayer);
        hanko.postReshares(pollId, kh, payload, sig);
    }

    function test_postReshares_ok_relayerSubmits() public {
        uint256 pollId = _closedPollWithThreeVotes();
        vm.expectEmit(true, true, false, true);
        emit Reshared(pollId, k1, hex"c0ffee");
        _reshare(k1, pollId, hex"c0ffee");
        assertTrue(hanko.resharedBy(pollId, k1));
    }

    function test_postReshares_onceOnly() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _reshare(k1, pollId, hex"c0ffee");
        bytes memory sig = _sign(k1, hanko.reshareDigest(pollId, k1, hex"c0ffee"));
        vm.expectRevert(Hanko.AlreadyReshared.selector);
        hanko.postReshares(pollId, k1, hex"c0ffee", sig);
    }

    function test_postReshares_badSigAndSwappedActor() public {
        uint256 pollId = _closedPollWithThreeVotes();
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postReshares(pollId, k1, hex"01", hex"deadbeef");

        bytes memory sigOfK1 = _sign(k1, hanko.reshareDigest(pollId, k1, hex"01"));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postReshares(pollId, k2, hex"01", sigOfK1);

        // a different payload than the one signed
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postReshares(pollId, k1, hex"02", sigOfK1);
    }

    function test_postReshares_guards() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.expectRevert(Hanko.PollNotClosed.selector);
        hanko.postReshares(pollId, k1, hex"01", hex"01");

        vm.warp(closesAt);
        vm.expectRevert(abi.encodeWithSelector(Hanko.NotKeyholder.selector, outsider));
        hanko.postReshares(pollId, outsider, hex"01", hex"01");

        vm.expectRevert(Hanko.PayloadTooLarge.selector);
        hanko.postReshares(pollId, k1, new bytes(64 * 1024 + 1), hex"01");
        _reshare(k1, pollId, new bytes(64 * 1024));

        vm.warp(closesAt + WINDOW);
        vm.expectRevert(Hanko.RevealOver.selector);
        hanko.postReshares(pollId, k2, hex"01", hex"01");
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
        bytes memory sig = _sign(k2, hanko.tallyDigest(pollId, k2, _totals(2, 1, 0), 0));
        vm.expectRevert(Hanko.RevealOver.selector);
        hanko.postTally(pollId, k2, _totals(2, 1, 0), 0, sig);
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
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, k1, _totals(1, 1, 0), 0));
        vm.expectRevert(abi.encodeWithSelector(Hanko.TotalMismatch.selector, 2, 3));
        hanko.postTally(pollId, k1, _totals(1, 1, 0), 0, sig);

        // invents a ballot
        sig = _sign(k1, hanko.tallyDigest(pollId, k1, _totals(2, 1, 1), 0));
        vm.expectRevert(abi.encodeWithSelector(Hanko.TotalMismatch.selector, 4, 3));
        hanko.postTally(pollId, k1, _totals(2, 1, 1), 0, sig);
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
        vm.expectRevert(Hanko.BadTotalsLength.selector);
        hanko.postTally(pollId, k1, two, 0, hex"01");
    }

    function test_tally_nonKeyholderRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        MockKeyStatus(KEY_STATUS).set(outsider, true, true);
        bytes memory sig = _sign(outsider, hanko.tallyDigest(pollId, outsider, _totals(2, 1, 0), 0));
        vm.expectRevert(abi.encodeWithSelector(Hanko.NotKeyholder.selector, outsider));
        hanko.postTally(pollId, outsider, _totals(2, 1, 0), 0, sig);
    }

    function test_tally_doublePostRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(2, 1, 0), 0);
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, k1, _totals(2, 1, 0), 0));
        vm.expectRevert(Hanko.AlreadyPosted.selector);
        hanko.postTally(pollId, k1, _totals(2, 1, 0), 0, sig);
    }

    function test_tally_afterFinalizeRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(2, 1, 0), 0);
        _post(k2, pollId, _totals(2, 1, 0), 0);
        bytes memory sig = _sign(k3, hanko.tallyDigest(pollId, k3, _totals(0, 3, 0), 0));
        vm.expectRevert(Hanko.AlreadyFinalized.selector);
        hanko.postTally(pollId, k3, _totals(0, 3, 0), 0, sig);
    }

    function test_tally_beforeCloseRefused() public {
        uint256 pollId = _newPoll(_allowlist());
        _cast(v1, pollId, "ct", 1);
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, k1, _totals(1, 0, 0), 0));
        vm.expectRevert(Hanko.PollNotClosed.selector);
        hanko.postTally(pollId, k1, _totals(1, 0, 0), 0, sig);
    }

    function test_tally_badSigRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollId, k1, _totals(2, 1, 0), 0, hex"deadbeef");
    }

    function test_tally_actorSwappedRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        // k1's signature submitted as if it were k2's post
        bytes memory sigOfK1 = _sign(k1, hanko.tallyDigest(pollId, k1, _totals(2, 1, 0), 0));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollId, k2, _totals(2, 1, 0), 0, sigOfK1);
    }

    function test_tally_sigOverOtherTotalsRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        // k1 signed (3,0,0) but submits (2,1,0)
        bytes memory sig = _sign(k1, hanko.tallyDigest(pollId, k1, _totals(3, 0, 0), 0));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollId, k1, _totals(2, 1, 0), 0, sig);
    }

    function test_tally_replayAcrossPollsRefused() public {
        uint256 pollA = _closedPollWithThreeVotes();
        vm.warp(1);
        closesAt = uint64(block.timestamp + 1 hours);
        uint256 pollB = _newPoll(_allowlist());
        _cast(v1, pollB, "x", 1);
        _cast(v2, pollB, "y", 2);
        _cast(v3, pollB, "z", 3);
        vm.warp(closesAt);

        bytes memory sigForA = _sign(k1, hanko.tallyDigest(pollA, k1, _totals(2, 1, 0), 0));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollB, k1, _totals(2, 1, 0), 0, sigForA);
    }

    function test_tally_sigOverBallotDigestRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        bytes memory wrong = _sign(k1, hanko.ballotDigest(pollId, k1, "ct", _envelopes(1)));
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.postTally(pollId, k1, _totals(2, 1, 0), 0, wrong);
    }

    function test_tally_keyholderWithoutRegisteredKeyRefused() public {
        uint256 pollId = _closedPollWithThreeVotes();
        MockKeyStatus(KEY_STATUS).set(k1, false, false);
        vm.expectRevert(abi.encodeWithSelector(Hanko.NoPqKey.selector, k1));
        hanko.postTally(pollId, k1, _totals(2, 1, 0), 0, hex"01");
    }

    function test_views_unknownPoll() public {
        vm.expectRevert(Hanko.UnknownPoll.selector);
        hanko.status(1);
        vm.expectRevert(Hanko.UnknownPoll.selector);
        hanko.getPoll(1);
    }

    // ------------------------------------------------------------ audit regressions

    /// AUD-01: a stale signed ballot held by a relayer must not roll back a later re-vote.
    function test_audit_staleBallotCannotRollBackRevote() public {
        uint256 pollId = _newPoll(_allowlist());
        bytes[3] memory envA = _envelopes(1);
        bytes[3] memory envB = _envelopes(2);
        bytes memory sigA = _sign(v1, hanko.ballotDigest(pollId, v1, "A", envA)); // signed first, held back
        bytes memory sigB = _sign(v1, hanko.ballotDigest(pollId, v1, "B", envB)); // the voter's revote
        vm.prank(relayer);
        hanko.castBallot(pollId, v1, "B", envB, sigB);
        vm.prank(relayer);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.castBallot(pollId, v1, "A", envA, sigA);
        assertEq(hanko.latestBallot(pollId, v1), 1);
        assertEq(hanko.ballotCount(), 1);
    }

    /// AUD-02: a stale signed KEM registration must not roll back a key rotation.
    function test_audit_staleKemRegistrationCannotRollBackRotation() public {
        bytes memory oldKey = _kemKey(40);
        bytes memory newKey = _kemKey(41);
        bytes memory sigOld = _sign(k1, hanko.kemKeyDigest(k1, oldKey));
        hanko.registerKemKey(k1, oldKey, sigOld);
        _registerKem(k1, 41); // rotation to newKey
        assertEq(hanko.kemKeyOf(k1), newKey);
        vm.expectRevert(Hanko.BadPqcSignature.selector);
        hanko.registerKemKey(k1, oldKey, sigOld); // replay of the old signature
        assertEq(hanko.kemKeyOf(k1), newKey);
    }

    /// Boundary: exactly at closesAt ballots are refused and tallies accepted; at closesAt + window the reveal is over.
    function test_audit_deadlineBoundariesDoNotOverlap() public {
        uint256 pollId = _newPoll(_allowlist());
        _cast(v1, pollId, "ct", 1);
        vm.warp(closesAt);
        bytes[3] memory env = _envelopes(9);
        bytes memory sig = _sign(v2, hanko.ballotDigest(pollId, v2, "x", env));
        vm.expectRevert(Hanko.PollClosed.selector);
        hanko.castBallot(pollId, v2, "x", env, sig);
        _post(k1, pollId, _totals(1, 0, 0), 0);
        vm.warp(closesAt + WINDOW - 1);
        _post(k2, pollId, _totals(1, 0, 0), 0); // last second still finalizes
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Finalized));
    }

    /// A finalized result is never downgraded to CouldNotCount by time.
    function test_audit_finalizedStaysFinalizedAfterWindow() public {
        uint256 pollId = _closedPollWithThreeVotes();
        _post(k1, pollId, _totals(2, 1, 0), 0);
        _post(k2, pollId, _totals(2, 1, 0), 0);
        vm.warp(closesAt + WINDOW + 365 days);
        assertEq(uint8(hanko.status(pollId)), uint8(Hanko.Status.Finalized));
    }

    /// Malformed (long, garbage) pqcKeyStatus return data fails closed.
    function test_audit_garbageKeyStatusReturnFailsClosed() public {
        uint256 pollId = _newPoll(_allowlist());
        vm.etch(KEY_STATUS, address(new GarbageLongPrecompile()).code);
        vm.expectRevert();
        hanko.castBallot(pollId, v1, "ct", _envelopes(1), hex"01");
    }
}
