// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {ISlab} from "@slabcash/interfaces/ISlab.sol";

/// @title NftLocker
/// @notice Holds the Ink NFT behind an InkGacha card. Send the card here and the NFT comes back in the
///         same transaction. Nobody has special rights: only the card gets the NFT out.
/// @dev    Works by plain transfers in both directions, never by pulling. Collections with a transfer
///         validator may refuse a contract that moves tokens for someone else.
contract NftLocker is IERC721Receiver {
    struct Locked {
        IERC721 nft;
        uint256 id;
    }

    ISlab public immutable slabs;
    /// @notice The NFT waiting behind a card. Zero address: nothing is locked for it.
    mapping(uint256 slabId => Locked) public lockedFor;

    event NftLocked(uint256 indexed slabId, address indexed nft, uint256 indexed id, address from);
    event NftClaimed(uint256 indexed slabId, address indexed nft, uint256 indexed id, address to);

    error AlreadyLocked();
    error NothingLocked();
    error WrongNft();

    constructor(ISlab slabs_) {
        slabs = slabs_;
    }

    /// @notice A card arrives: its sender gets the NFT. An NFT arrives with `abi.encode(slabId)`: it is
    ///         locked for that card, if the card names exactly this NFT. If the card itself is here
    ///         from an earlier claim, the sender gets the card back.
    function onERC721Received(address, address from, uint256 tokenId, bytes calldata data) external returns (bytes4) {
        if (msg.sender == address(slabs)) {
            Locked memory l = lockedFor[tokenId];
            if (address(l.nft) == address(0)) revert NothingLocked();
            delete lockedFor[tokenId];
            emit NftClaimed(tokenId, address(l.nft), l.id, from);
            l.nft.safeTransferFrom(address(this), from, l.id);
        } else {
            uint256 slabId = abi.decode(data, (uint256));
            if (address(lockedFor[slabId].nft) != address(0)) revert AlreadyLocked();
            ISlab.ExternalNFT memory e = slabs.getExternalNFTInfo(slabId);
            if (
                e.chainId != block.chainid || !Strings.equal(e.externalContract, Strings.toHexString(msg.sender))
                    || !Strings.equal(e.externalTokenId, Strings.toString(tokenId))
                    || IERC721(msg.sender).ownerOf(tokenId) != address(this)
            ) revert WrongNft();
            address holder = slabs.ownerOf(slabId); // reverts for a burned card
            lockedFor[slabId] = Locked(IERC721(msg.sender), tokenId);
            emit NftLocked(slabId, msg.sender, tokenId, from);
            if (holder == address(this)) slabs.safeTransferFrom(address(this), from, slabId);
        }
        return this.onERC721Received.selector;
    }
}
