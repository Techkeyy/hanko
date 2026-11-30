// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Hanko
/// @notice Secret-ballot polls on QoreChain with post-quantum authentication.
///
/// Every action is authorized by the actor's ML-DSA-87 signature, verified on chain. An ECDSA key alone can do
/// nothing in Hanko. No function depends on msg.sender: the actor is an explicit parameter, and anyone (the
/// actor's own wallet or a relayer) may submit the signed action.
///
/// Each ballot is a ciphertext (plus three sealed key-share envelopes, one per keyholder) that the voter
/// authorises with an ML-DSA signature, verified by the pqcVerify precompile against the key the voter
/// registered on chain (pqcKeyStatus). After the poll closes, 2 of the 3 keyholders count the ballots off chain
/// and post signed totals. Two matching posts finalize the poll.
///
/// What this contract does NOT hide or guarantee (read before relying on it):
///  - Keyholders can see every ballot: any two of the three can reconstruct the ballot keys.
///  - Two colluding keyholders can agree on a false breakdown of the totals. The contract only enforces that
///    sum(totals) + spoiled equals the number of unique voters, so no ballot can be silently dropped; it cannot
///    check which option a ballot went to.
///  - Turnout is public: who voted, and when, is visible on chain (ballot content is not). With a relayer, the
///    relayer also sees which ballots it forwards.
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
    uint256 public constant KEM_KEY_LENGTH = 1568; // ML-KEM-1024 public key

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
        bool openPoll; // true: anyone with a registered PQ key may vote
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
    mapping(bytes32 digest => bool) public usedBallotDigest;
    /// Content hash (pollId, totals, spoiled) each keyholder posted; two equal hashes finalize.
    mapping(uint256 pollId => mapping(address keyholder => bytes32)) public tallyDigestOf;
    mapping(uint256 pollId => mapping(address keyholder => bool)) public resharedBy;
    mapping(address creator => uint256) public creatorNonce;
    /// Signed-action counters: a signature is valid only at the nonce it was made for, so a stale signature
    /// (a held-back ballot, an old key registration) can never roll back a newer action.
    mapping(uint256 pollId => mapping(address voter => uint256)) public ballotNonce;
    mapping(address account => uint256) public kemNonce;
    /// Hanko's own keyholder registry (QoreX refuses MsgRegisterKEMKey from websites).
    mapping(address account => bytes) public kemKeyOf;
    /// Per-poll copy of the 3 keyholder KEM keys at creation, so a later rotation cannot change what voters seal to.
    mapping(uint256 pollId => bytes[3]) internal pollKemKeys;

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
    event KemKeyRegistered(address indexed account, bytes kemPublicKey);
    event BallotCast(
        uint256 indexed pollId, uint256 indexed ballotId, address indexed voter, bytes ciphertext, bytes[3] envelopes
    );
    event Reshared(uint256 indexed pollId, address indexed keyholder, bytes payload);
    event TallyPosted(uint256 indexed pollId, address indexed keyholder, bytes32 digest);
    event Disputed(uint256 indexed pollId);
    event Finalized(uint256 indexed pollId, uint256[] totals, uint256 spoiled);

    // ---------------------------------------------------------------- errors

    error InvalidChainId();
    error PrecompileUnavailable();
    error NoPqKey(address account);
    error BadPqcSignature();
    error UnknownPoll();
    error BadOptionCount();
    error ClosesInPast();
    error BadRevealWindow();
    error BadKeyholders();
    error KeyholderWithoutKemKey(address account);
    error BadKemKeyLength();
    error NotEligible();
    error PollClosed();
    error PollNotClosed();
    error RevealOver();
    error AlreadyFinalized();
    error BadCiphertextSize();
    error BadEnvelopeSize();
    error DuplicateBallot();
    error PayloadTooLarge();
    error NotKeyholder(address account);
    error AlreadyPosted();
    error AlreadyReshared();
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

    // ---------------------------------------------------------------- actions

    /// Registers (or rotates) `account`'s ML-KEM-1024 public key, authorised by the account's ML-DSA signature.
    function registerKemKey(address account, bytes calldata kemPublicKey, bytes calldata pqSig) external {
        if (kemPublicKey.length != KEM_KEY_LENGTH) revert BadKemKeyLength();
        _requirePqSignature(account, signArbitraryBytes(kemKeyDigest(account, kemPublicKey)), pqSig);
        ++kemNonce[account];
        kemKeyOf[account] = kemPublicKey;
        emit KemKeyRegistered(account, kemPublicKey);
    }

    /// Creates a poll for `creator`, authorised by the creator's ML-DSA signature over pollDigest.
    function createPoll(
        address creator,
        string calldata question,
        string[] calldata options,
        uint64 closesAt,
        uint64 revealWindow,
        address[3] calldata keyholders,
        address[] calldata voters,
        bytes calldata pqSig
    ) external returns (uint256 pollId) {
        if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
            revert BadOptionCount();
        }
        if (closesAt <= block.timestamp) revert ClosesInPast();
        if (revealWindow < MIN_REVEAL_WINDOW || revealWindow > MAX_REVEAL_WINDOW) revert BadRevealWindow();
        if (
            keyholders[0] == address(0) || keyholders[1] == address(0) || keyholders[2] == address(0)
                || keyholders[0] == keyholders[1] || keyholders[0] == keyholders[2] || keyholders[1] == keyholders[2]
        ) revert BadKeyholders();
        for (uint256 i; i < 3; ++i) {
            if (kemKeyOf[keyholders[i]].length == 0) revert KeyholderWithoutKemKey(keyholders[i]);
        }

        bytes32 digest = pollDigest(creator, question, options, closesAt, revealWindow, keyholders, voters);
        _requirePqSignature(creator, signArbitraryBytes(digest), pqSig);
        ++creatorNonce[creator];

        pollId = ++pollCount;
        Poll storage p = polls[pollId];
        p.creator = creator;
        p.openPoll = voters.length == 0;
        p.closesAt = closesAt;
        p.revealWindow = revealWindow;
        p.optionCount = uint8(options.length);
        p.contentHash = keccak256(abi.encode(question, options));
        p.keyholders = keyholders;
        for (uint256 i; i < 3; ++i) {
            pollKemKeys[pollId][i] = kemKeyOf[keyholders[i]];
        }
        for (uint256 i; i < voters.length; ++i) {
            allowed[pollId][voters[i]] = true;
        }

        emit PollCreated(
            pollId, creator, question, options, closesAt, revealWindow, keyholders, voters.length == 0, voters.length
        );
    }

    function castBallot(
        uint256 pollId,
        address voter,
        bytes calldata ciphertext,
        bytes[3] calldata envelopes,
        bytes calldata pqSig
    ) external {
        Poll storage p = _poll(pollId);
        if (block.timestamp >= p.closesAt) revert PollClosed();
        if (!p.openPoll && !allowed[pollId][voter]) revert NotEligible();
        if (ciphertext.length == 0 || ciphertext.length > MAX_CIPHERTEXT) revert BadCiphertextSize();
        for (uint256 i; i < 3; ++i) {
            if (envelopes[i].length == 0 || envelopes[i].length > MAX_ENVELOPE) revert BadEnvelopeSize();
        }

        bytes32 digest = ballotDigest(pollId, voter, ciphertext, envelopes);
        if (usedBallotDigest[digest]) revert DuplicateBallot();
        _requirePqSignature(voter, signArbitraryBytes(digest), pqSig);
        usedBallotDigest[digest] = true;
        ++ballotNonce[pollId][voter];

        uint256 ballotId = ++ballotCount;
        ballots[ballotId] = Ballot({pollId: pollId, voter: voter, digest: digest});
        if (latestBallot[pollId][voter] == 0) ++p.uniqueVoters;
        latestBallot[pollId][voter] = ballotId;

        emit BallotCast(pollId, ballotId, voter, ciphertext, envelopes);
    }

    /// A keyholder re-seals their opened shares to the other two keyholders. The payload is opaque to the
    /// contract. Once per keyholder per poll.
    function postReshares(uint256 pollId, address keyholder, bytes calldata payload, bytes calldata pqSig) external {
        Poll storage p = _poll(pollId);
        _requireKeyholder(p, keyholder);
        _requireRevealWindow(p);
        if (payload.length > MAX_RESHARE_PAYLOAD) revert PayloadTooLarge();
        if (resharedBy[pollId][keyholder]) revert AlreadyReshared();
        _requirePqSignature(keyholder, signArbitraryBytes(reshareDigest(pollId, keyholder, payload)), pqSig);
        resharedBy[pollId][keyholder] = true;
        emit Reshared(pollId, keyholder, payload);
    }

    function postTally(
        uint256 pollId,
        address keyholder,
        uint256[] calldata totals,
        uint256 spoiled,
        bytes calldata pqSig
    ) external {
        Poll storage p = _poll(pollId);
        _requireKeyholder(p, keyholder);
        _requireRevealWindow(p);
        if (p.finalized) revert AlreadyFinalized();
        if (tallyDigestOf[pollId][keyholder] != bytes32(0)) revert AlreadyPosted();
        if (totals.length != p.optionCount) revert BadTotalsLength();

        uint256 sum = spoiled;
        for (uint256 i; i < totals.length; ++i) {
            sum += totals[i];
        }
        if (sum != p.uniqueVoters) revert TotalMismatch(sum, p.uniqueVoters);

        _requirePqSignature(keyholder, signArbitraryBytes(tallyDigest(pollId, keyholder, totals, spoiled)), pqSig);

        bytes32 content = tallyContentHash(pollId, totals, spoiled);
        tallyDigestOf[pollId][keyholder] = content;
        ++p.tallyCount;
        emit TallyPosted(pollId, keyholder, content);

        bool matched;
        for (uint256 i; i < 3; ++i) {
            address kh = p.keyholders[i];
            if (kh != keyholder && tallyDigestOf[pollId][kh] == content) matched = true;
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

    /// The keyholder KEM keys as of poll creation (what voters must seal to).
    function getPollKemKeys(uint256 pollId) external view returns (bytes[3] memory) {
        _poll(pollId);
        return pollKemKeys[pollId];
    }

    function getResult(uint256 pollId)
        external
        view
        returns (bool finalized, uint256[] memory totals, uint256 spoiled)
    {
        Poll storage p = _poll(pollId);
        return (p.finalized, p.totals, p.spoiled);
    }

    function tallyPosted(uint256 pollId, address keyholder) external view returns (bool) {
        return tallyDigestOf[pollId][keyholder] != bytes32(0);
    }

    // ---- digests (what each actor signs; public so the frontend can compute and display them)

    function kemKeyDigest(address account, bytes calldata kemPublicKey) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                "hanko-kem-v1", block.chainid, address(this), account, keccak256(kemPublicKey), kemNonce[account]
            )
        );
    }

    /// Binds the creator's current nonce, so a creation signature cannot be replayed.
    function pollDigest(
        address creator,
        string calldata question,
        string[] calldata options,
        uint64 closesAt,
        uint64 revealWindow,
        address[3] calldata keyholders,
        address[] calldata voters
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                "hanko-poll-v1",
                block.chainid,
                address(this),
                creator,
                keccak256(abi.encode(question, options)),
                closesAt,
                revealWindow,
                keyholders,
                keccak256(abi.encode(voters)),
                creatorNonce[creator]
            )
        );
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
                keccak256(envelopes[2]),
                ballotNonce[pollId][voter]
            )
        );
    }

    function reshareDigest(uint256 pollId, address keyholder, bytes calldata payload) public view returns (bytes32) {
        return
            keccak256(
                abi.encode("hanko-reshare-v1", block.chainid, address(this), pollId, keyholder, keccak256(payload))
            );
    }

    /// What a keyholder signs: binds the keyholder, the poll and the counts.
    function tallyDigest(uint256 pollId, address keyholder, uint256[] calldata totals, uint256 spoiled)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode("hanko-tally-v1", block.chainid, address(this), pollId, keyholder, totals, spoiled));
    }

    /// Keyholder-independent hash of the counts; two keyholders posting the same value finalize the poll.
    function tallyContentHash(uint256 pollId, uint256[] calldata totals, uint256 spoiled)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode("hanko-tally-content-v1", block.chainid, address(this), pollId, totals, spoiled));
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

    function _requireKeyholder(Poll storage p, address account) internal view {
        if (account != p.keyholders[0] && account != p.keyholders[1] && account != p.keyholders[2]) {
            revert NotKeyholder(account);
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

    /// Reads the account's registered ML-DSA key. Fails closed if the precompile is inactive (it then answers
    /// success with empty data) or the account has no registered key.
    ///
    /// possessionProven is deliberately NOT required: live accounts report registered=true, possessionProven=false,
    /// which would lock out real voters. Possession is shown stronger and fresher by the ML-DSA signature that
    /// every action supplies, verified against this key over a digest that binds the actor, the chain id and
    /// this contract.
    function _pqKey(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) =
            PQC_KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!ok || ret.length < 160) revert PrecompileUnavailable();
        bool registered;
        (registered,, pubkey,) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered) revert NoPqKey(account);
    }

    /// The key is read on every call and never stored, so a key rotated on chain is picked up automatically.
    function _requirePqSignature(address account, bytes memory message, bytes calldata sig) internal view {
        bytes memory pubkey = _pqKey(account);
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall(abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, sig, message));
        if (!ok || ret.length != 32) revert PrecompileUnavailable();
        if (!abi.decode(ret, (bool))) revert BadPqcSignature();
    }
}
