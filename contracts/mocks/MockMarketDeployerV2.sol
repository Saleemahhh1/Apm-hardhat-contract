// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract MockMarketDeployerV2 {
    address public immutable factory;
    address public immutable returnedMarket;

    constructor(address factoryAddress, address marketAddress) {
        factory = factoryAddress;
        returnedMarket = marketAddress;
    }

    function deployMarket(
        address,
        string calldata,
        uint256,
        address,
        address
    ) external view returns (address marketAddress) {
        require(msg.sender == factory, "Only factory");
        return returnedMarket;
    }
}
