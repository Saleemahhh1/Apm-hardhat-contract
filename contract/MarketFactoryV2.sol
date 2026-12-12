// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IMarketDeployerV2 {
    function factory() external view returns (address);
    function deployMarket(
        address tokenAddress,
        string calldata question,
        uint256 deadline,
        address treasury,
        address marketOwner
    ) external returns (address marketAddress);
}

interface IPredictionMarketV2Pause {
    function setTradingPaused(bool paused) external;
    function owner() external view returns (address);
    function setResult(uint8 result) external;
}

interface IPredictionMarketV2Identity {
    function token() external view returns (address);
    function factory() external view returns (address);
    function treasury() external view returns (address);
    function owner() external view returns (address);
    function deadline() external view returns (uint256);
    function question() external view returns (string memory);
}

contract MarketFactoryV2 is Ownable, ReentrancyGuard {
    IERC20 public immutable token;
    address public treasury;
    address public marketDeployer;

    address[] public allMarkets;
    mapping(address => address[]) public userMarkets;
    mapping(address => bool) public isMarket;
    mapping(address => mapping(address => bool)) public isMarketKeeper;

    event MarketCreated(address indexed marketAddress, string question, address indexed creator, uint256 deadline);
    event MarketResolved(address indexed marketAddress, uint8 indexed winningChoice, address indexed resolver);
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);
    event MarketTradingPauseUpdated(address indexed marketAddress, bool paused, address indexed operator);
    event MarketKeeperAuthorizationUpdated(address indexed marketAddress, address indexed keeper, bool authorized, address indexed operator);
    event MarketDeployerSet(address indexed deployer);

    constructor(address tokenAddress, address treasuryAddress) Ownable(msg.sender) {
        require(tokenAddress != address(0) && tokenAddress.code.length > 0, "Invalid token");
        require(treasuryAddress != address(0), "Treasury zero");
        require(IERC20Metadata(tokenAddress).decimals() == 18, "APM must use 18 decimals");
        token = IERC20(tokenAddress);
        treasury = treasuryAddress;
    }

    function setMarketDeployer(address deployer) external onlyOwner {
        require(marketDeployer == address(0), "Deployer already set");
        require(deployer != address(0) && deployer.code.length > 0, "Invalid deployer");
        require(IMarketDeployerV2(deployer).factory() == address(this), "Deployer factory mismatch");
        marketDeployer = deployer;
        emit MarketDeployerSet(deployer);
    }

    function createMarket(string memory question, uint256 deadline)
        external
        nonReentrant
        returns (address marketAddress)
    {
        require(marketDeployer != address(0), "Market deployer not configured");
        require(bytes(question).length > 0, "Question required");
        require(deadline > block.timestamp, "Invalid deadline");

        marketAddress = IMarketDeployerV2(marketDeployer).deployMarket(
            address(token), question, deadline, treasury, msg.sender
        );
        require(
            marketAddress != address(0) &&
            marketAddress.code.length > 0 &&
            !isMarket[marketAddress],
            "Invalid deployed market"
        );

        IPredictionMarketV2Identity deployedMarket = IPredictionMarketV2Identity(marketAddress);
        require(
            deployedMarket.factory() == address(this) &&
            deployedMarket.token() == address(token) &&
            deployedMarket.treasury() == treasury &&
            deployedMarket.owner() == msg.sender &&
            deployedMarket.deadline() == deadline &&
            keccak256(bytes(deployedMarket.question())) == keccak256(bytes(question)),
            "Deployed market mismatch"
        );

        isMarket[marketAddress] = true;
        allMarkets.push(marketAddress);
        userMarkets[msg.sender].push(marketAddress);
        emit MarketCreated(marketAddress, question, msg.sender, deadline);
    }

    function resolveMarket(address marketAddress, uint8 winningChoice) external {
        require(isMarket[marketAddress], "Unknown market");
        // Only the platform/factory owner may finalize a market result.
        // The market creator may submit evidence but cannot resolve their own market.
        require(msg.sender == owner(), "Only factory owner can resolve");
        IPredictionMarketV2Pause(marketAddress).setResult(winningChoice);
        emit MarketResolved(marketAddress, winningChoice, msg.sender);
    }

    function setMarketKeeper(address marketAddress, address keeper, bool authorized) external onlyOwner {
        require(isMarket[marketAddress], "Unknown market");
        require(keeper != address(0), "Keeper zero");
        require(isMarketKeeper[marketAddress][keeper] != authorized, "Keeper status unchanged");
        isMarketKeeper[marketAddress][keeper] = authorized;
        emit MarketKeeperAuthorizationUpdated(marketAddress, keeper, authorized, msg.sender);
    }

    function setMarketTradingPaused(address marketAddress, bool paused) external {
        require(isMarket[marketAddress], "Unknown market");
        address marketOwner = IPredictionMarketV2Pause(marketAddress).owner();
        if (paused) {
            require(msg.sender == marketOwner || msg.sender == owner() || isMarketKeeper[marketAddress][msg.sender], "Not authorized");
        } else {
            require(msg.sender == owner(), "Only factory owner can resume");
        }
        IPredictionMarketV2Pause(marketAddress).setTradingPaused(paused);
        emit MarketTradingPauseUpdated(marketAddress, paused, msg.sender);
    }

    function setTreasury(address newTreasury) external onlyOwner {
        require(newTreasury != address(0), "Treasury zero");
        address previousTreasury = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(previousTreasury, newTreasury);
    }


    function getAllMarkets() external view returns (address[] memory) {
        return allMarkets;
    }

    function getUserMarkets(address user) external view returns (address[] memory) {
        return userMarkets[user];
    }

    function getMarketCount() external view returns (uint256) {
        return allMarkets.length;
    }
}
