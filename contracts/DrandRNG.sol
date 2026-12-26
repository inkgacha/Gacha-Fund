// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IRandomNumberGenerator} from "@slabcash/interfaces/IRandomNumberGenerator.sol";

interface IRandomConsumer {
    function randomNumberCallback(uint256 requestId, uint256[] memory randomNumbers) external;
}

/// @title DrandRNG
/// @notice Random numbers for the card machine, taken from drand's public "quicknet" beacon.
///
///         A request is tied to a beacon round that has not been published yet. Once drand
///         publishes it, anyone can hand the signature to `fulfill`. The BLS signature is checked
///         here with the BLS12-381 precompiles (EIP-2537), so whoever delivers it cannot choose or
///         change the result, and no operator has to be trusted.
contract DrandRNG is IRandomNumberGenerator {
    uint256 public constant GENESIS = 1692803367;
    uint256 public constant PERIOD = 3;
    /// @dev Rounds between a request and the round that decides it (30 to 33 seconds). This is the
    ///      room for Ink's block clock to run behind real time without the result being known.
    uint256 public constant ROUND_DELAY = 11;

    address private constant MODEXP = address(0x05);
    address private constant G1ADD = address(0x0b);
    address private constant PAIRING = address(0x0f);
    address private constant MAP_FP_TO_G1 = address(0x10);

    bytes private constant DST_PRIME = "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_\x2b";
    /// @dev BLS12-381 base field modulus, 64 bytes.
    bytes private constant P =
        hex"000000000000000000000000000000001a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab";
    /// @dev Minus the G2 generator, EIP-2537 encoding.
    bytes private constant NEG_G2 =
        hex"00000000000000000000000000000000024aa2b2f08f0a91260805272dc51051c6e47ad4fa403b02b4510b647ae3d1770bac0326a805bbefd48056c8c121bdb80000000000000000000000000000000013e02b6052719f607dacd3a088274f65596bd0d09920b61ab5da61bbdc7f5049334cf11213945d57e5ac7d055d042b7e000000000000000000000000000000000d1b3cc2c7027888be51d9ef691d77bcb679afda66c73f17f9ee3837a55024f78c71363275a75d75d86bab79f74782aa0000000000000000000000000000000013fa4d4a0ad8b1ce186ed5061789213d993923066dddaf1040bc3ff59f825c78df74f2d75467e25e0f55f8a00fa030ed";
    /// @dev quicknet public key (chain 52db9ba7...e971), EIP-2537 encoding.
    bytes private constant PUBLIC_KEY =
        hex"000000000000000000000000000000000d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a0000000000000000000000000000000003cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d106451000000000000000000000000000000000e5db2b6bfbb01c867749cadffca88b36c24f3012ba09fc4d3022c5c37dce0f977d3adb5d183c7477c442b1f045152730000000000000000000000000000000001a714f2edb74119a2f2b0d5a7c75ba902d163700a61bc224ededd8e63aef7be1aaf8e93d7a9718b047ccddb3eb5d68b";

    struct Request {
        uint64 round;
        uint32 amount;
        bool done;
    }

    address public immutable machine;
    uint256 public lastRequestId;
    mapping(uint256 => Request) public requests;

    event RandomnessRequested(uint256 indexed requestId, uint256 indexed round, uint256 amount);
    event RandomnessDelivered(uint256 indexed requestId, uint256 indexed round, bytes32 seed);

    error BadSignature();
    error PrecompileFailed();

    constructor(address machine_) {
        if (machine_ == address(0)) revert InvalidSlabMachineAddress(machine_);
        machine = machine_;
        emit SlabMachineAdded(machine_);
    }

    function requestRandomNumbers(uint256 amount) external returns (uint256 requestId) {
        if (msg.sender != machine) revert InvalidSender(msg.sender, machine);
        requestId = ++lastRequestId;
        uint256 round = currentRound() + ROUND_DELAY;
        requests[requestId] = Request(uint64(round), uint32(amount), false);
        emit RandomnessRequested(requestId, round, amount);
    }

    /// @notice Deliver the drand signature for a request. Anyone can call this.
    /// @param signature The round's G1 signature, uncompressed in EIP-2537 encoding (128 bytes).
    function fulfill(uint256 requestId, bytes calldata signature) external {
        Request storage r = requests[requestId];
        if (r.round == 0 || r.done) revert InvalidRequest(requestId);
        if (!verify(r.round, signature)) revert BadSignature();
        r.done = true;

        bytes32 seed = keccak256(abi.encode(signature, requestId));
        uint256[] memory numbers = new uint256[](r.amount);
        for (uint256 i; i < numbers.length; ++i) {
            numbers[i] = uint256(keccak256(abi.encode(seed, i)));
        }
        emit RandomnessDelivered(requestId, r.round, seed);
        IRandomConsumer(machine).randomNumberCallback(requestId, numbers);
    }

    function currentRound() public view returns (uint256) {
        return (block.timestamp - GENESIS) / PERIOD + 1;
    }

    /// @notice True when `signature` is drand quicknet's signature for `round`.
    function verify(uint256 round, bytes calldata signature) public view returns (bool) {
        if (signature.length != 128) return false;
        (bool ok, bytes memory out) =
            PAIRING.staticcall(abi.encodePacked(signature, NEG_G2, _hashToG1(uint64(round)), PUBLIC_KEY));
        // A malformed point makes the precompile fail: that is a bad signature, not a match.
        return ok && out.length == 32 && abi.decode(out, (uint256)) == 1;
    }

    /// @dev RFC 9380 hash_to_curve, suite BLS12381G1_XMD:SHA-256_SSWU_RO_.
    function _hashToG1(uint64 round) private view returns (bytes memory) {
        bytes32 message = sha256(abi.encodePacked(round));
        bytes32 b0 = sha256(abi.encodePacked(new bytes(64), message, uint16(128), uint8(0), DST_PRIME));
        bytes32 b1 = sha256(abi.encodePacked(b0, uint8(1), DST_PRIME));
        bytes32 b2 = sha256(abi.encodePacked(b0 ^ b1, uint8(2), DST_PRIME));
        bytes32 b3 = sha256(abi.encodePacked(b0 ^ b2, uint8(3), DST_PRIME));
        bytes32 b4 = sha256(abi.encodePacked(b0 ^ b3, uint8(4), DST_PRIME));
        return _call(
            G1ADD, abi.encodePacked(_call(MAP_FP_TO_G1, _modP(b1, b2)), _call(MAP_FP_TO_G1, _modP(b3, b4)))
        );
    }

    function _modP(bytes32 hi, bytes32 lo) private view returns (bytes memory) {
        return _call(MODEXP, abi.encodePacked(uint256(64), uint256(1), uint256(64), hi, lo, uint8(1), P));
    }

    function _call(address precompile, bytes memory input) private view returns (bytes memory out) {
        bool ok;
        (ok, out) = precompile.staticcall(input);
        if (!ok || out.length == 0) revert PrecompileFailed();
    }
}
