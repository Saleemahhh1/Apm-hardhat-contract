// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IMarketDeployerV2 {
    function factory() external view returns (address);
    function deployMarket(
        address tokenAddress,
        string calldata question,
        uint256 deadline,
        uint256 feeBps,
        address treasury,
        address marketOwner
    ) external returns (address marketAddress);
}

interface IPredictionMarketV2Pause {
    function setTradingPaused(bool paused) external;
    function owner() external view returns (address);
    function setResult(uint8 result) external;
}

contract MarketFactoryV2 is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    address public treasury;
    address public marketDeployer;

    uint256 public constant CREATION_FEE = 100 ether;
    uint256 public constant MAX_FEE_BPS = 1000;
    uint256 public defaultFeeBps = 200;

    address[] public allMarkets;
    mapping(address => address[]) public userMarkets;
    mapping(address => bool) public isMarket;
    mapping(address => mapping(address => bool)) public isMarketKeeper;

    event MarketCreated(address indexed marketAddress, string question, address indexed creator, uint256 deadline, uint256 feeBps);
    event MarketResolved(address indexed marketAddress, uint8 indexed winningChoice, address indexed resolver);
    event CreationFeeCollected(address indexed creator, address indexed treasury, uint256 amount);
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);
    event MarketTradingPauseUpdated(address indexed marketAddress, bool paused, address indexed operator);
    event MarketKeeperAuthorizationUpdated(address indexed marketAddress, address indexed keeper, bool authorized, address indexed operator);
    event DefaultFeeUpdated(uint256 previousFeeBps, uint256 newFeeBps);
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

    function createMarket(string memory question, uint256 deadline, uint256 feeBps)
        external
        nonReentrant
        returns (address marketAddress)
    {
        require(marketDeployer != address(0), "Market deployer not configured");
        require(bytes(question).length > 0, "Question required");
        require(deadline > block.timestamp, "Invalid deadline");

        uint256 effectiveFeeBps = feeBps == 0 ? defaultFeeBps : feeBps;
        require(effectiveFeeBps <= MAX_FEE_BPS, "Fee exceeds maximum");

        uint256 balanceBefore = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), CREATION_FEE);
        uint256 balanceAfter = token.balanceOf(address(this));
        require(balanceAfter >= balanceBefore && balanceAfter - balanceBefore == CREATION_FEE, "Unsupported token transfer");
        token.safeTransfer(treasury, CREATION_FEE);
        emit CreationFeeCollected(msg.sender, treasury, CREATION_FEE);

        marketAddress = IMarketDeployerV2(marketDeployer).deployMarket(
            address(token), question, deadline, effectiveFeeBps, treasury, msg.sender
        );
        require(marketAddress != address(0) && !isMarket[marketAddress], "Invalid deployed market");
        isMarket[marketAddress] = true;
        allMarkets.push(marketAddress);
        userMarkets[msg.sender].push(marketAddress);
        emit MarketCreated(marketAddress, question, msg.sender, deadline, effectiveFeeBps);
    }

    function resolveMarket(address marketAddress, uint8 winningChoice) external {
        require(isMarket[marketAddress], "Unknown market");
        address marketOwner = IPredictionMarketV2Pause(marketAddress).owner();
        require(msg.sender == marketOwner || msg.sender == owner(), "Not authorized");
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

    function setDefaultFee(uint256 newFeeBps) external onlyOwner {
        require(newFeeBps <= MAX_FEE_BPS, "Fee exceeds maximum");
        uint256 previousFeeBps = defaultFeeBps;
        defaultFeeBps = newFeeBps;
        emit DefaultFeeUpdated(previousFeeBps, newFeeBps);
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
