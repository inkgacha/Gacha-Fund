// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base} from "./Base.t.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {ISlab} from "@slabcash/interfaces/ISlab.sol";
import {ISlabMachine} from "@slabcash/interfaces/ISlabMachine.sol";
import {SlabRarity} from "@slabcash/SlabRarity.sol";
import {NftLocker} from "../contracts/NftLocker.sol";
import {MockNFT} from "../contracts/dev/Mocks.sol";

contract LockerTest is Base {
    NftLocker locker;
    MockNFT nft;

    function setUp() public override {
        super.setUp();
        locker = new NftLocker(slabs);
        nft = new MockNFT();
    }

    function _card(address collection, uint256 tokenId, uint256 chain) internal returns (uint256 slabId) {
        vm.prank(owner);
        slabId = slabs.safeMint(owner, "", ISlab.ExternalNFT(chain, Strings.toHexString(collection), Strings.toString(tokenId)));
    }

    function _locked(uint256 tokenId) internal returns (uint256 slabId) {
        slabId = _card(address(nft), tokenId, block.chainid);
        nft.mint(owner, tokenId);
        vm.prank(owner);
        nft.safeTransferFrom(owner, address(locker), tokenId, abi.encode(slabId));
    }

    function test_fromTheMachineToTheNft() public {
        // Fill every tier, so any draw hits a card with an NFT behind it.
        ISlabMachine.SlabDeposit[] memory d = new ISlabMachine.SlabDeposit[](5);
        for (uint256 i; i < 5; ++i) d[i] = ISlabMachine.SlabDeposit(_locked(100 + i), 60e6, SlabRarity(i));
        vm.startPrank(owner);
        slabs.setApprovalForAll(address(machine), true);
        machine.deposit(d);
        vm.stopPrank();
        _seats(alice, 0, 1, 1e6, 2e6);
        uint256 card = _pullCard(7);
        (, uint256 nftId) = locker.lockedFor(card);

        vm.startPrank(alice);
        vault.buy(card);
        slabs.safeTransferFrom(alice, address(locker), card);
        vm.stopPrank();
        assertEq(nft.ownerOf(nftId), alice);
        assertEq(slabs.ownerOf(card), address(locker));
    }

    function test_onlyTheCardGetsTheNftOut() public {
        uint256 card = _locked(1);
        vm.prank(alice);
        vm.expectRevert();
        slabs.safeTransferFrom(owner, address(locker), card);
        // Calling the hook by hand does nothing useful: the caller is taken for an NFT collection.
        vm.prank(alice);
        vm.expectRevert(NftLocker.AlreadyLocked.selector);
        locker.onERC721Received(alice, alice, 1, abi.encode(card));
        assertEq(nft.ownerOf(1), address(locker));
    }

    function test_nftMustMatchTheCard() public {
        uint256 card = _card(address(nft), 1, block.chainid);
        uint256 otherChain = _card(address(nft), 2, 1);
        MockNFT fake = new MockNFT();
        nft.mint(owner, 2);
        fake.mint(owner, 1);
        vm.startPrank(owner);
        vm.expectRevert(NftLocker.WrongNft.selector);
        nft.safeTransferFrom(owner, address(locker), 2, abi.encode(card));
        vm.expectRevert(NftLocker.WrongNft.selector);
        fake.safeTransferFrom(owner, address(locker), 1, abi.encode(card));
        vm.expectRevert(NftLocker.WrongNft.selector);
        nft.safeTransferFrom(owner, address(locker), 2, abi.encode(otherChain));
        vm.expectRevert();
        nft.safeTransferFrom(owner, address(locker), 2);
        vm.stopPrank();
    }

    function test_collectionCannotFakeADelivery() public {
        uint256 card = _card(address(nft), 9, block.chainid);
        nft.mint(alice, 9);
        vm.prank(address(nft));
        vm.expectRevert(NftLocker.WrongNft.selector);
        locker.onERC721Received(alice, alice, 9, abi.encode(card));
    }

    function test_cardWithoutNftBounces() public {
        uint256 card = _card(address(nft), 1, block.chainid);
        vm.prank(owner);
        vm.expectRevert(NftLocker.NothingLocked.selector);
        slabs.safeTransferFrom(owner, address(locker), card);
        assertEq(slabs.ownerOf(card), owner);
    }

    function test_claimedNftCanBeWrappedAgain() public {
        uint256 card = _locked(1);
        vm.startPrank(owner);
        slabs.safeTransferFrom(owner, address(locker), card);
        nft.transferFrom(owner, bob, 1);
        vm.stopPrank();
        vm.prank(bob);
        nft.safeTransferFrom(bob, address(locker), 1, abi.encode(card));
        assertEq(slabs.ownerOf(card), bob);
        assertEq(nft.ownerOf(1), address(locker));
        vm.prank(bob);
        slabs.safeTransferFrom(bob, address(locker), card);
        assertEq(nft.ownerOf(1), bob);
    }

    function test_ownerTakesBackUnsoldPrizes() public {
        uint256 card = _locked(1);
        ISlabMachine.SlabDeposit[] memory d = new ISlabMachine.SlabDeposit[](1);
        d[0] = ISlabMachine.SlabDeposit(card, 60e6, SlabRarity(0));
        vm.startPrank(owner);
        slabs.setApprovalForAll(address(machine), true);
        machine.deposit(d);
        machine.withdrawCards(_ids(card));
        slabs.safeTransferFrom(owner, address(locker), card);
        vm.stopPrank();
        assertEq(nft.ownerOf(1), owner);
    }
}
