// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC721Enumerable} from '@openzeppelin/contracts/token/ERC721/extensions/IERC721Enumerable.sol';

/**
 * Encapsulates an external RWA and creates a representation of it on an EVM compatible blockchain. This
 * can then be traded and eventually burnt to redeem the token on the origin protocol.
 */
interface ISlab is IERC721Enumerable {
    error CallerCannotMint();
    error SlabAlreadyMinted();

    event SlabMinted(uint indexed _tokenId, string _externalContract, string _externalTokenId);
    event SlabRedeemed(uint indexed _tokenId, bytes _recipient);

    /**
     * Contains information about the external NFT that has been encapsulated. This will allow
     * the protocol to determine the unwrapping process.
     *
     * @custom:member chainId The chainId of the external NFT (0 for Solana)
     * @custom:member externalContract The address of the external NFT contract
     * @custom:member externalTokenId The tokenId of the external NFT
     */
    struct ExternalNFT {
        uint chainId;
        string externalContract;
        string externalTokenId;
    }

    function getExternalNFTInfo(uint _tokenId) external view returns (ExternalNFT memory data_);
    function isMinted(string memory _externalContract, string memory _externalTokenId)
        external
        view
        returns (bool isMinted_);
    function redeem(uint _tokenId, bytes memory _recipient) external;
    function safeMint(address _to, string memory _uri, ExternalNFT memory _data) external returns (uint tokenId_);
    function safeMintBatch(address _to, string[] memory _uri, ExternalNFT[] memory _data)
        external
        returns (uint[] memory tokenIds_);
    function validMinter(address _minter) external view returns (bool isValid_);

    /// Ownable calls

    function setValidCaller(address _minter, bool _isValid) external;
}
