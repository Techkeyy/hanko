// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Hanko
/// @notice Secret-ballot polls on QoreChain with post-quantum authentication.
///
/// Each ballot is a ciphertext (plus three sealed key-share envelopes, one per keyholder) that the voter
/// authorises with an ML-DSA signature, verified on chain by the pqcVerify precompile against the key the voter
/// registered on chain (pqcKeyStatus, possession proven). After the poll closes, 2 of the 3 keyholders count the
/// ballots off chain and post signed totals. Two matching posts finalize the poll.
///
/// What this contract does NOT hide or guarantee (read before relying on it):
///  - Keyholders can see every ballot: any two of the three can reconstruct the ballot keys.
///  - Two colluding keyholders can agree on a false breakdown of the totals. The contract only enforces that
///    sum(totals) + spoiled equals the number of unique voters, so no ballot can be silently dropped; it cannot
///    check which option a ballot went to.
///  - Turnout is public: who voted, and when, is visible on chain (ballot content is not).
///  - Not receipt-free: a voter can prove how they voted by revealing their ballot secrets.
///  - Ballot bytes live in event logs only; recounting later needs an archive node.
///
/// No owner, no admin, no upgradeability, no setters.
/// Messages follow QoreSign message-signing-v1, exactly what QoreX `signArbitrary` signs:
///   pqcVerify message = "qorechain-msg-v1|" + nativeChainId + "|" + data
/// where `data` is the lowercase 0x-prefixed hex of a bytes32 digest.
contract Hanko {
    // ---------------------------------------------------------------- constants

    /// Lowercase on purpose: a mixed-case address literal fails the checksum check.
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    uint256 public constant MIN_OPTIONS = 2;
    uint256 public constant MAX_OPTIONS = 10;
    uint64 public constant MIN_REVEAL_WINDOW = 10 minutes;
    uint64 public constant MAX_REVEAL_WINDOW = 7 days;
    uint256 public constant MAX_CIPHERTEXT = 2048;
    uint256 public constant MAX_ENVELOPE = 4096;
    uint256 public constant MAX_RESHARE_PAYLOAD = 64 * 1024;

    // ---------------------------------------------------------------- types

    enum Status {
        Open,
        Counting,
        Disputed,
        Finalized,
        CouldNotCount
    }

    struct Poll {
        address creator;
        bool openPoll; // true: anyone with a proven PQ key may vote
        bool finalized;
        uint64 closesAt;
        uint64 revealWindow;
        uint8 optionCount;
        uint8 tallyCount; // keyholders that have posted
        uint256 uniqueVoters;
        uint256 spoiled; // set on finalize
        bytes32 contentHash; // keccak256(abi.encode(question, options))
        address[3] keyholders;
        uint256[] totals; // set on finalize
    }

    struct Ballot {
        uint256 pollId;
        address voter;
        bytes32 digest;
    }

    // ---------------------------------------------------------------- state

    /// "qorechain-msg-v1|<nativeChainId>|"
    bytes internal domainPrefix;
    string public nativeChainId;

    uint256 public pollCount;
    uint256 public ballotCount;

    mapping(uint256 pollId => Poll) internal polls;
    mapping(uint256 pollId => mapping(address voter => bool)) public allowed;
    mapping(uint256 pollId => mapping(address voter => uint256 ballotId)) public latestBallot;
    mapping(uint256 ballotId => Ballot) public ballots;
    mapping(uint256 pollId => mapping(address keyholder => bytes32)) public tallyDigestOf;

    // ---------------------------------------------------------------- events

    event PollCreated(
        uint256 indexed pollId,
        address indexed creator,
        string question,
        string[] options,
        uint64 closesAt,
        uint64 revealWindow,
        address[3] keyholders,
        bool openPoll,
        uint256 voterCount
    );
    event BallotCast(
        uint256 indexed pollId,
        uint256 indexed ballotId,
        address indexed voter,
        bytes ciphertext,
        bytes[3] envelopes
    );
    event Reshared(uint256 indexed pollId, address indexed keyholder, bytes payload);
    event TallyPosted(uint256 indexed pollId, address indexed keyholder, bytes32 digest);
    event Disputed(uint256 indexed pollId);
    event Finalized(uint256 indexed pollId, uint256[] totals, uint256 spoiled);

    // ---------------------------------------------------------------- errors

    error InvalidChainId();
    error PrecompileUnavailable();
    error NoProvenPqKey(address account);
    error BadPqcSignature();
    error UnknownPoll();
    error BadOptionCount();
    error ClosesInPast();
    error BadRevealWindow();
    error BadKeyholders();
    error NotEligible();
    error PollClosed();
    error PollNotClosed();
    error RevealOver();
    error AlreadyFinalized();
    error BadCiphertextSize();
    error BadEnvelopeSize();
    error PayloadTooLarge();
    error NotKeyholder();
    error AlreadyPosted();
    error BadTotalsLength();
    error TotalMismatch(uint256 counted, uint256 expected);

    // ---------------------------------------------------------------- constructor

    constructor(string memory nativeChainId_) {
        bytes memory id = bytes(nativeChainId_);
        if (id.length == 0 || id.length > 64) revert InvalidChainId();
        for (uint256 i; i < id.length; ++i) {
            bytes1 c = id[i];
            bool ok = (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c == "." || c == "_"
                || c == "-";
            if (!ok) revert InvalidChainId();
        }
        nativeChainId = nativeChainId_;
        domainPrefix = bytes.concat("qorechain-msg-v1|", id, "|");
    }

    // ---------------------------------------------------------------- polls

    function createPoll(
        string calldata question,
        string[] calldata options,
        uint64 closesAt,
        uint64 revealWindow,
        address[3] calldata keyholders,
        address[] calldata voters
    ) external returns (uint256 pollId) {
        if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) revert BadOptionCount();
        if (closesAt <= block.timestamp) revert ClosesInPast();
        if (revealWindow < MIN_REVEAL_WINDOW || revealWindow > MAX_REVEAL_WINDOW) revert BadRevealWindow();
        if (
            keyholders[0] == address(0) || keyholders[1] == address(0) || keyholders[2] == address(0)
                || keyholders[0] == keyholders[1] || keyholders[0] == keyholders[2] || keyholders[1] == keyholders[2]
        ) revert BadKeyholders();
        for (uint256 i; i < 3; ++i) {
            _provenKey(keyholders[i]);
        }

        pollId = ++pollCount;
        Poll storage p = polls[pollId];
        p.creator = msg.sender;
        p.openPoll = voters.length == 0;
        p.closesAt = closesAt;
        p.revealWindow = revealWindow;
        p.optionCount = uint8(options.length);
        p.contentHash = keccak256(abi.encode(question, options));
        p.keyholders = keyholders;
        for (uint256 i; i < voters.length; ++i) {
            allowed[pollId][voters[i]] = true;
        }

        emit PollCreated(
            pollId, msg.sender, question, options, closesAt, revealWindow, keyholders, voters.length == 0, voters.length
        );
    }

    function castBallot(uint256 pollId, bytes calldata ciphertext, bytes[3] calldata envelopes, bytes calldata pqSig)
        external
    {
        Poll storage p = _poll(pollId);
        if (block.timestamp >= p.closesAt) revert PollClosed();
        if (!p.openPoll && !allowed[pollId][msg.sender]) revert NotEligible();
        if (ciphertext.length == 0 || ciphertext.length > MAX_CIPHERTEXT) revert BadCiphertextSize();
        for (uint256 i; i < 3; ++i) {
            if (envelopes[i].length == 0 || envelopes[i].length > MAX_ENVELOPE) revert BadEnvelopeSize();
        }

        bytes32 digest = ballotDigest(pollId, msg.sender, ciphertext, envelopes);
        _requirePqSignature(msg.sender, signArbitraryBytes(digest), pqSig);

        uint256 ballotId = ++ballotCount;
        ballots[ballotId] = Ballot({pollId: pollId, voter: msg.sender, digest: digest});
        if (latestBallot[pollId][msg.sender] == 0) ++p.uniqueVoters;
        latestBallot[pollId][msg.sender] = ballotId;

        emit BallotCast(pollId, ballotId, msg.sender, ciphertext, envelopes);
    }

    /// Keyholders re-seal their opened shares to the other two keyholders. The payload is opaque to the contract.
    function postReshares(uint256 pollId, bytes calldata payload) external {
        Poll storage p = _poll(pollId);
        _requireKeyholder(p);
        _requireRevealWindow(p);
        if (payload.length > MAX_RESHARE_PAYLOAD) revert PayloadTooLarge();
        emit Reshared(pollId, msg.sender, payload);
    }

    function postTally(uint256 pollId, uint256[] calldata totals, uint256 spoiled, bytes calldata pqSig) external {
        Poll storage p = _poll(pollId);
        _requireKeyholder(p);
        _requireRevealWindow(p);
        if (p.finalized) revert AlreadyFinalized();
        if (tallyDigestOf[pollId][msg.sender] != bytes32(0)) revert AlreadyPosted();
        if (totals.length != p.optionCount) revert BadTotalsLength();

        uint256 sum = spoiled;
        for (uint256 i; i < totals.length; ++i) {
            sum += totals[i];
        }
        if (sum != p.uniqueVoters) revert TotalMismatch(sum, p.uniqueVoters);

        bytes32 digest = tallyDigest(pollId, totals, spoiled);
        _requirePqSignature(msg.sender, signArbitraryBytes(digest), pqSig);

        tallyDigestOf[pollId][msg.sender] = digest;
        ++p.tallyCount;
        emit TallyPosted(pollId, msg.sender, digest);

        bool matched;
        for (uint256 i; i < 3; ++i) {
            address kh = p.keyholders[i];
            if (kh != msg.sender && tallyDigestOf[pollId][kh] == digest) matched = true;
        }
        if (matched) {
            p.finalized = true;
            p.totals = totals;
            p.spoiled = spoiled;
            emit Finalized(pollId, totals, spoiled);
        } else if (p.tallyCount >= 2) {
            emit Disputed(pollId);
        }
    }

    // ---------------------------------------------------------------- views

    function status(uint256 pollId) public view returns (Status) {
        Poll storage p = _poll(pollId);
        if (p.finalized) return Status.Finalized;
        if (block.timestamp < p.closesAt) return Status.Open;
        if (block.timestamp >= uint256(p.closesAt) + p.revealWindow) return Status.CouldNotCount;
        return p.tallyCount >= 2 ? Status.Disputed : Status.Counting;
    }

    function getPoll(uint256 pollId) external view returns (Poll memory) {
        return _poll(pollId);
    }

    function getResult(uint256 pollId) external view returns (bool finalized, uint256[] memory totals, uint256 spoiled) {
        Poll storage p = _poll(pollId);
        return (p.finalized, p.totals, p.spoiled);
    }

    function tallyPosted(uint256 pollId, address keyholder) external view returns (bool) {
        return tallyDigestOf[pollId][keyholder] != bytes32(0);
    }

    function ballotDigest(uint256 pollId, address voter, bytes calldata ciphertext, bytes[3] calldata envelopes)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                "hanko-ballot-v1",
                block.chainid,
                address(this),
                pollId,
                voter,
                keccak256(ciphertext),
                keccak256(envelopes[0]),
                keccak256(envelopes[1]),
                keccak256(envelopes[2])
            )
        );
    }

    function tallyDigest(uint256 pollId, uint256[] calldata totals, uint256 spoiled) public view returns (bytes32) {
        return keccak256(abi.encode("hanko-tally-v1", block.chainid, address(this), pollId, totals, spoiled));
    }

    /// The exact bytes QoreX signArbitrary signs for `digest`:
    /// "qorechain-msg-v1|" + nativeChainId + "|" + lowercase 0x-hex(digest) (66 chars).
    function signArbitraryBytes(bytes32 digest) public view returns (bytes memory) {
        return bytes.concat(domainPrefix, _hex(digest));
    }

    // ---------------------------------------------------------------- internals

    function _poll(uint256 pollId) internal view returns (Poll storage p) {
        p = polls[pollId];
        if (p.creator == address(0)) revert UnknownPoll();
    }

    function _requireKeyholder(Poll storage p) internal view {
        if (msg.sender != p.keyholders[0] && msg.sender != p.keyholders[1] && msg.sender != p.keyholders[2]) {
            revert NotKeyholder();
        }
    }

    function _requireRevealWindow(Poll storage p) internal view {
        if (block.timestamp < p.closesAt) revert PollNotClosed();
        if (block.timestamp >= uint256(p.closesAt) + p.revealWindow) revert RevealOver();
    }

    function _hex(bytes32 v) internal pure returns (bytes memory out) {
        bytes16 alphabet = "0123456789abcdef";
        out = new bytes(66);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < 32; ++i) {
            out[2 + 2 * i] = alphabet[uint8(v[i]) >> 4];
            out[3 + 2 * i] = alphabet[uint8(v[i]) & 0x0f];
        }
    }

    /// Reads the account's registered key. Fail closed if the precompile is inactive (it then answers
    /// success with empty data) or the account has no registered key with proven possession.
    function _provenKey(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!ok || ret.length == 0) revert PrecompileUnavailable();
        bool registered;
        bool possessionProven;
        (registered,, pubkey, possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered || !possessionProven) revert NoProvenPqKey(account);
    }

    /// The key is read on every call and never stored, so a key rotated on chain is picked up automatically.
    function _requirePqSignature(address account, bytes memory message, bytes calldata sig) internal view {
        bytes memory pubkey = _provenKey(account);
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall(abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, sig, message));
        if (!ok || ret.length == 0) revert PrecompileUnavailable();
        if (!abi.decode(ret, (bool))) revert BadPqcSignature();
    }
}
