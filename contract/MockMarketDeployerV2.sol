// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @dev Test-only deployer used to verify that the factory rejects invalid market addresses.
contract MockMarketDeployerV2 {
    address public immutable factory;
    address public immutable marketAddress;

    constructor(address factoryAddress, address marketAddress_) {
        factory = factoryAddress;
        marketAddress = marketAddress_;
    }

    function deployMarket(
        address,
        string calldata,
        uint256,
        address,
        address
    ) external view returns (address) {
        require(msg.sender == factory, "Only factory");
        return marketAddress;
    }
}
