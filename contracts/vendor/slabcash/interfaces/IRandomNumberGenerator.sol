// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IRandomNumberGenerator {
    error InvalidRequest(uint _requestId);
    error InvalidNumberCount(uint _requestId);
    error InvalidSender(address _sender, address _expectedSender);
    error InvalidSlabMachineAddress(address _slabMachine);
    error NotImplemented();

    event SlabMachineAdded(address indexed _slabMachine);
    event SlabMachineRemoved(address indexed _slabMachine);

    function requestRandomNumbers(uint _amount) external returns (uint requestId_);
}
