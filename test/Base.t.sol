// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {UnifiedGridManagerV22} from "../contracts/vendor/takeover/UnifiedGridManagerV22.sol";
import {CreateGridParams} from "../contracts/vendor/takeover/libraries/UGMV22Types.sol";
import {IGrid} from "../contracts/vendor/takeover/interfaces/IGrid.sol";
import {SlabMachine} from "@slabcash/SlabMachine.sol";
import {SlabRarity} from "@slabcash/SlabRarity.sol";
import {ISlab} from "@slabcash/interfaces/ISlab.sol";
import {ISlabMachine} from "@slabcash/interfaces/ISlabMachine.sol";
import {IRandomNumberGenerator} from "@slabcash/interfaces/IRandomNumberGenerator.sol";

import {GachaVault, IGridForVault} from "../contracts/GachaVault.sol";
import {Burner} from "../contracts/Burner.sol";
import {HookitYield, IGridForYield} from "../contracts/HookitYield.sol";
import {InkSlab} from "../contracts/InkSlab.sol";
import {RarityOdds} from "../contracts/RarityOdds.sol";
import {IHookitEscrow, IHookitRouter} from "../contracts/interfaces/IHookit.sol";
import {MockHookit, MockRNG, MockUSDC} from "../contracts/dev/Mocks.sol";

/// @dev The whole system with the real grid and card machine, and stand-ins for USDC, Hookit and drand.
abstract contract Base is Test {
    uint256 constant T0 = 1_800_000_000;
    address owner = makeAddr("owner");
    address treasury = makeAddr("treasury");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address anyone = makeAddr("anyone");

    MockUSDC usdc;
    MockHookit hookit;
    MockRNG rng;
    UnifiedGridManagerV22 grid;
    SlabMachine machine;
    InkSlab slabs;
    GachaVault vault;
    Burner burner;
    HookitYield desk;
    uint256 id;

    function setUp() public virtual {
        vm.warp(T0);
        vm.startPrank(owner);
        usdc = new MockUSDC();
        hookit = new MockHookit(usdc);

        address weth = address(new MockUSDC());
        grid = new UnifiedGridManagerV22(owner, weth, weth, 200, 800, 2000, 500, 500);
        grid.setAllowedTaxToken(address(usdc), true);
        grid.setProtocolFeeReceiver(treasury);
        uint128[] memory prices = new uint128[](256);
        for (uint256 i; i < 256; ++i) prices[i] = 1e6;
        id = grid.createGrid(CreateGridParams(500, 256, 1800, address(usdc), address(0), prices));

        slabs = new InkSlab(owner);
        uint16[5] memory odds = [uint16(8000), 1300, 500, 180, 20];
        machine = new SlabMachine(
            address(slabs), address(usdc), address(new RarityOdds(odds)), ISlabMachine.MachineConfig(75e6, 0, 85, 1 days, 10)
        );
        rng = new MockRNG(address(machine));
        machine.setRandomNumberGenerator(IRandomNumberGenerator(address(rng)));
        machine.setClosed(false);

        vault = new GachaVault(usdc, IGridForVault(address(grid)), id, address(machine), owner);
        desk = new HookitYield(IGridForYield(address(grid)), id, address(hookit), IHookitEscrow(address(hookit)), owner);
        burner = new Burner(usdc, address(vault), IHookitRouter(address(hookit)), desk, 3, 100e6, 0.03 ether, owner);
        vault.setBurner(address(burner));
        grid.setApprovedAdapter(address(desk), true);
        grid.transferGridCreator(id, address(vault));
        vm.stopPrank();

        for (uint256 i; i < 2; ++i) {
            address who = i == 0 ? alice : bob;
            usdc.mint(who, 1_000_000e6);
            vm.prank(who);
            usdc.approve(address(grid), type(uint256).max);
            vm.prank(who);
            usdc.approve(address(vault), type(uint256).max);
        }
        vm.deal(owner, 10 ether);
        usdc.mint(address(machine), 10_000e6);
    }

    function _stock(uint256 count, uint256 value) internal {
        vm.startPrank(owner);
        slabs.setApprovalForAll(address(machine), true);
        ISlabMachine.SlabDeposit[] memory d = new ISlabMachine.SlabDeposit[](count * 5);
        for (uint256 i; i < d.length; ++i) {
            uint256 t = slabs.safeMint(owner, "", ISlab.ExternalNFT(0, "test", vm.toString(slabs.nextTokenId())));
            d[i] = ISlabMachine.SlabDeposit({tokenId: t, value: value, rarity: SlabRarity(i % 5)});
        }
        machine.deposit(d);
        vm.stopPrank();
    }

    function _seats(address who, uint256 from, uint256 count, uint256 price, uint256 pay) internal {
        IGrid.SeatAcquireParams[] memory p = new IGrid.SeatAcquireParams[](count);
        for (uint256 i; i < count; ++i) {
            p[i] = IGrid.SeatAcquireParams({seatId: from + i, price: price, amount: pay, maxPrice: 0});
        }
        vm.prank(who);
        grid.addBatch(id, p);
    }

    function _pullCard(uint256 seed) internal returns (uint256 tokenId) {
        usdc.mint(address(vault), 75e6);
        vm.prank(anyone);
        uint256 r = vault.pull();
        rng.send(r, seed);
        tokenId = slabs.tokenOfOwnerByIndex(address(vault), slabs.balanceOf(address(vault)) - 1);
    }

    function _launch() internal {
        vm.prank(owner);
        desk.launch{value: 0.001 ether}(abi.encodeCall(MockHookit.launch, ("InkGacha", "INKGACHA")));
    }

    function _ids(uint256 a) internal pure returns (uint256[] memory r) {
        r = new uint256[](1);
        r[0] = a;
    }
}
