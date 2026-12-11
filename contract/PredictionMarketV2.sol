// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Versioned market implementation. Existing PredictionMarket contracts remain untouched.
contract PredictionMarketV2 is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    address public immutable factory;
    address public immutable treasury;
    string public question;
    uint256 public immutable deadline;
    uint256 public immutable feeBps;

    uint256 public constant MAX_FEE_BPS = 1000;
    uint256 public constant BPS_DENOMINATOR = 10000;
    uint256 public constant YES = 1;
    uint256 public constant NO = 2;
    uint256 public constant MIN_POSITION = 100 ether;
    uint256 public constant CLAIM_FEE = 10 ether;
    uint256 public constant MAX_POSITION_PAGE_SIZE = 100;

    bool public resolved;
    bool public refundMode;
    bool public tradingPaused;
    uint8 public winningChoice;

    struct Position {
        address owner;
        uint8 choice;
        uint256 amount;
        bool claimed;
    }

    uint256 public nextPositionId = 1;
    uint256 public totalPositionCount;
    mapping(uint256 => Position) public positions;
    mapping(address => uint256[]) private userPositionIds;
    mapping(address => uint256) public userPositionCount;

    mapping(address => mapping(uint256 => uint256)) public stakes;
    mapping(uint256 => uint256) public totalStakedPerChoice;
    mapping(address => bool) public hasParticipated;
    mapping(address => mapping(uint256 => bool)) public hasParticipatedOnChoice;

    uint256 public participantCount;
    uint256 public yesParticipantCount;
    uint256 public noParticipantCount;
    uint256 public yesPositionCount;
    uint256 public noPositionCount;

    uint256 public yesPoolAtResolution;
    uint256 public noPoolAtResolution;
    uint256 public winnersPoolAtResolution;
    uint256 public losersPoolAtResolution;
    uint256 public totalPoolAtResolution;
    uint256 public winningPositionCountAtResolution;
    uint256 public totalWinningPositionsClaimed;
    uint256 public totalWinningStakeClaimed;
    uint256 public totalPaidOut;
    uint256 public totalFeesCollected;
    uint256 public totalRefunded;

    event TradingPauseUpdated(bool paused, address indexed factoryCaller);
    event BetPlaced(address indexed user, uint256 indexed choice, uint256 indexed positionId, uint256 amount);
    event MarketResolved(uint8 indexed winningChoice, uint256 yesPool, uint256 noPool, bool refundMode);
    event RewardClaimed(address indexed user, uint256 indexed positionId, uint256 winningStake, uint256 profitShare, uint256 fee, uint256 payout);
    event RefundClaimed(address indexed user, uint256 indexed positionId, uint256 amount);
    event RoundingDustTransferred(address indexed treasury, uint256 amount);

    modifier onlyFactory() {
        require(msg.sender == factory, "Only factory");
        _;
    }

    modifier tradingOpen() {
        require(!tradingPaused, "Trading paused");
        _;
    }

    modifier beforeDeadline() {
        require(block.timestamp < deadline, "Betting closed");
        _;
    }

    constructor(
        address tokenAddress,
        string memory marketQuestion,
        uint256 marketDeadline,
        address factoryAddress,
        uint256 marketFeeBps,
        address treasuryAddress,
        address marketOwner
    ) Ownable(marketOwner) {
        require(tokenAddress != address(0) && tokenAddress.code.length > 0, "Invalid token");
        require(factoryAddress != address(0) && factoryAddress.code.length > 0, "Invalid factory");
        require(treasuryAddress != address(0), "Treasury zero");
        require(bytes(marketQuestion).length > 0, "Question required");
        require(marketDeadline > block.timestamp, "Invalid deadline");
        require(marketFeeBps <= MAX_FEE_BPS, "Fee exceeds maximum");
        require(IERC20Metadata(tokenAddress).decimals() == 18, "APM must use 18 decimals");

        token = IERC20(tokenAddress);
        factory = factoryAddress;
        treasury = treasuryAddress;
        question = marketQuestion;
        deadline = marketDeadline;
        feeBps = marketFeeBps;
    }

    function placeBet(uint256 choice, uint256 amount)
        external
        beforeDeadline
        tradingOpen
        nonReentrant
    {
        require(!resolved, "Market resolved");
        require(choice == YES || choice == NO, "Invalid choice");
        require(amount >= MIN_POSITION, "Minimum position is 100 APM");

        uint256 balanceBefore = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 balanceAfter = token.balanceOf(address(this));
        require(balanceAfter >= balanceBefore && balanceAfter - balanceBefore == amount, "Unsupported token transfer");

        uint256 positionId = nextPositionId++;
        positions[positionId] = Position({
            owner: msg.sender,
            choice: uint8(choice),
            amount: amount,
            claimed: false
        });
        userPositionIds[msg.sender].push(positionId);
        userPositionCount[msg.sender] += 1;
        totalPositionCount += 1;
        stakes[msg.sender][choice] += amount;
        totalStakedPerChoice[choice] += amount;

        if (!hasParticipated[msg.sender]) {
            hasParticipated[msg.sender] = true;
            participantCount += 1;
        }
        if (!hasParticipatedOnChoice[msg.sender][choice]) {
            hasParticipatedOnChoice[msg.sender][choice] = true;
            if (choice == YES) yesParticipantCount += 1;
            else noParticipantCount += 1;
        }

        if (choice == YES) yesPositionCount += 1;
        else noPositionCount += 1;

        emit BetPlaced(msg.sender, choice, positionId, amount);
    }

    function setTradingPaused(bool paused) external onlyFactory {
        require(tradingPaused != paused, "Trading status unchanged");
        tradingPaused = paused;
        emit TradingPauseUpdated(paused, msg.sender);
    }

    function setResult(uint8 result) external onlyFactory {
        require(!resolved, "Already resolved");
        require(block.timestamp >= deadline, "Deadline not reached");
        require(result == YES || result == NO, "Invalid winning choice");

        resolved = true;
        winningChoice = result;
        yesPoolAtResolution = totalStakedPerChoice[YES];
        noPoolAtResolution = totalStakedPerChoice[NO];
        totalPoolAtResolution = yesPoolAtResolution + noPoolAtResolution;

        if (result == YES) {
            winnersPoolAtResolution = yesPoolAtResolution;
            losersPoolAtResolution = noPoolAtResolution;
            winningPositionCountAtResolution = yesPositionCount;
        } else {
            winnersPoolAtResolution = noPoolAtResolution;
            losersPoolAtResolution = yesPoolAtResolution;
            winningPositionCountAtResolution = noPositionCount;
        }

        if (winnersPoolAtResolution == 0) refundMode = true;
        emit MarketResolved(result, yesPoolAtResolution, noPoolAtResolution, refundMode);
    }

    /// @notice Claims one winning transaction/position. Each winning position incurs its own fixed 10 APM fee.
    /// @dev Refund-mode claims return principal without a claim fee.
    function claimPosition(uint256 positionId) external nonReentrant {
        require(resolved, "Market not resolved");
        Position storage position = positions[positionId];
        require(position.owner == msg.sender, "Not position owner");
        require(!position.claimed, "Position already claimed");

        position.claimed = true;

        if (refundMode) {
            totalRefunded += position.amount;
            token.safeTransfer(msg.sender, position.amount);
            emit RefundClaimed(msg.sender, positionId, position.amount);
            return;
        }

        require(position.choice == winningChoice, "Position did not win");
        uint256 profitShare = losersPoolAtResolution == 0
            ? 0
            : (position.amount * losersPoolAtResolution) / winnersPoolAtResolution;
        uint256 grossPayout = position.amount + profitShare;
        require(grossPayout >= CLAIM_FEE, "Claim fee exceeds payout");
        uint256 payout = grossPayout - CLAIM_FEE;

        totalWinningPositionsClaimed += 1;
        totalWinningStakeClaimed += position.amount;
        totalPaidOut += payout;
        totalFeesCollected += CLAIM_FEE;

        token.safeTransfer(treasury, CLAIM_FEE);
        token.safeTransfer(msg.sender, payout);

        emit RewardClaimed(msg.sender, positionId, position.amount, profitShare, CLAIM_FEE, payout);

        if (totalWinningPositionsClaimed == winningPositionCountAtResolution) {
            uint256 distributed = totalPaidOut + totalFeesCollected;
            uint256 remaining = totalPoolAtResolution - distributed;
            if (remaining > 0) {
                token.safeTransfer(treasury, remaining);
                emit RoundingDustTransferred(treasury, remaining);
            }
        }
    }

    function getYesPool() external view returns (uint256) {
        return totalStakedPerChoice[YES];
    }

    function getNoPool() external view returns (uint256) {
        return totalStakedPerChoice[NO];
    }

    function getTotalPool() external view returns (uint256) {
        return totalStakedPerChoice[YES] + totalStakedPerChoice[NO];
    }

    function getUserStakes(address user) external view returns (uint256 yesStake, uint256 noStake) {
        yesStake = stakes[user][YES];
        noStake = stakes[user][NO];
    }

    function getUserPositionIdsPage(address user, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory page)
    {
        require(limit > 0 && limit <= MAX_POSITION_PAGE_SIZE, "Invalid page size");
        uint256 count = userPositionIds[user].length;
        if (offset >= count) return new uint256[](0);
        uint256 end = offset + limit;
        if (end > count) end = count;
        page = new uint256[](end - offset);
        for (uint256 i = offset; i < end; i++) {
            page[i - offset] = userPositionIds[user][i];
        }
    }

    function getMarketStatus() external view returns (string memory) {
        if (resolved && refundMode) return "Refund";
        if (resolved) return "Resolved";
        if (block.timestamp >= deadline) return "AwaitingResolution";
        return "Open";
    }
}
