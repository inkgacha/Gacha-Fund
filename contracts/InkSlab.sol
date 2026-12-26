// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {ISlab} from "@slabcash/interfaces/ISlab.sol";

/// @title InkSlab
/// @notice One token per card. `ExternalNFT` says which outside item the token stands for (for a
///         graded card: the grader and its certificate number). Burning it with `redeem` is the
///         holder's claim on that item; the issuer has to honour it, the contract cannot.
contract InkSlab is ERC721Enumerable, Ownable, ISlab {
    uint256 public nextTokenId = 1;
    mapping(address => bool) public validMinter;
    mapping(uint256 => string) private _uris;
    mapping(uint256 => ExternalNFT) private _external;
    mapping(bytes32 => bool) private _minted;

    error NotSlabHolder();

    constructor(address owner_) ERC721("InkGacha Slab", "INKSLAB") Ownable(owner_) {
        validMinter[owner_] = true;
    }

    function setValidCaller(address minter, bool valid) external onlyOwner {
        validMinter[minter] = valid;
    }

    function safeMint(address to, string memory uri, ExternalNFT memory data) public returns (uint256 tokenId) {
        if (!validMinter[msg.sender]) revert CallerCannotMint();
        bytes32 key = _key(data.externalContract, data.externalTokenId);
        if (_minted[key]) revert SlabAlreadyMinted();
        _minted[key] = true;
        tokenId = nextTokenId++;
        _uris[tokenId] = uri;
        _external[tokenId] = data;
        emit SlabMinted(tokenId, data.externalContract, data.externalTokenId);
        _safeMint(to, tokenId);
    }

    function safeMintBatch(address to, string[] memory uris, ExternalNFT[] memory data)
        external
        returns (uint256[] memory tokenIds)
    {
        require(uris.length == data.length, "length");
        tokenIds = new uint256[](uris.length);
        for (uint256 i; i < uris.length; ++i) tokenIds[i] = safeMint(to, uris[i], data[i]);
    }

    /// @notice Burn a card to claim the item behind it. `recipient` is free-form delivery data;
    ///         it is public, so never put a home address in it.
    function redeem(uint256 tokenId, bytes memory recipient) external {
        if (ownerOf(tokenId) != msg.sender) revert NotSlabHolder();
        _burn(tokenId);
        emit SlabRedeemed(tokenId, recipient);
    }

    function getExternalNFTInfo(uint256 tokenId) external view returns (ExternalNFT memory) {
        return _external[tokenId];
    }

    function isMinted(string memory externalContract, string memory externalTokenId) external view returns (bool) {
        return _minted[_key(externalContract, externalTokenId)];
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return _uris[tokenId];
    }

    function _key(string memory a, string memory b) private pure returns (bytes32) {
        return keccak256(abi.encode(a, b));
    }
}
