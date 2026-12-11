// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./PredictionMarketV2.sol";

/// @notice Keeps PredictionMarketV2 creation bytecode out of the factory runtime bytecode.
contract MarketDeployerV2 {
    address public immutable factory;

    constructor(address factoryAddress) {
        require(factoryAddress != address(0) && factoryAddress.code.length > 0, "Invalid factory");
        factory = factoryAddress;
    }

    function deployMarket(
        address tokenAddress,
        string calldata question,
        uint256 deadline,
        uint256 feeBps,
        address treasury,
        address marketOwner
    ) external returns (address marketAddress) {
        require(msg.sender == factory, "Only factory");
        PredictionMarketV2 market = new PredictionMarketV2(
            tokenAddress,
            question,
            deadline,
            factory,
            feeBps,
            treasury,
            marketOwner
        );
        return address(market);
    }
}
