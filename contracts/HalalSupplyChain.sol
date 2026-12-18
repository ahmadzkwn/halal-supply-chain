// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title HalalSupplyChain
 * @author Group BloxChain (BICS 4336 / CSCI 4312 - IIUM)
 * @notice Tracks Halal Omega-3 softgel supplement batches across a 4-tier supply chain
 *         (Producer -> JAKIM Halal Authority -> Distributor -> Retailer) with role-based
 *         access control, strict lifecycle validation, and tamper-proof event logging.
 */
contract HalalSupplyChain {
    // =========================================================================
    // 1. STAKEHOLDER ROLES & ACCESS CONTROL
    // =========================================================================

    /// @notice System Admin (contract deployer) authorized to register stakeholder roles
    address public admin;

    /// @notice Role mappings for authorized supply chain participants
    mapping(address => bool) public producers;
    mapping(address => bool) public halalAuthorities;
    mapping(address => bool) public distributors;
    mapping(address => bool) public retailers;

    /// @dev Restricts function execution to the System Admin
    modifier onlyAdmin() {
        require(msg.sender == admin, "Access denied: Caller is not System Admin");
        _;
    }

    /// @dev Restricts function execution to registered Producers (Manufacturers)
    modifier onlyProducer() {
        require(producers[msg.sender], "Access denied: Caller is not a registered Producer");
        _;
    }

    /// @dev Restricts function execution to registered Halal Authorities (JAKIM)
    modifier onlyHalalAuthority() {
        require(halalAuthorities[msg.sender], "Access denied: Caller is not a registered Halal Authority");
        _;
    }

    /// @dev Restricts function execution to registered Distributors (Logistics Providers)
    modifier onlyDistributor() {
        require(distributors[msg.sender], "Access denied: Caller is not a registered Distributor");
        _;
    }

    /// @dev Restricts function execution to registered Retailers (Pharmacies)
    modifier onlyRetailer() {
        require(retailers[msg.sender], "Access denied: Caller is not a registered Retailer");
        _;
    }

    // =========================================================================
    // 2. DATA STRUCTURES
    // =========================================================================

    /// @notice Strict linear lifecycle states for a supplement production batch
    enum BatchStatus {
        Created,
        Certified,
        TransferredToDistributor,
        InTransit,
        TransferredToRetailer,
        AtRetailer
    }

    /// @notice On-chain record representing a single production batch
    struct Batch {
        string batchId;             // Unique batch identifier (e.g., "OMG-2026-001")
        string productName;         // Product description (e.g., "PureSea Halal Omega-3 Softgel 1000mg")
        string manufacturingDate;   // Production date (e.g., "2026-12-01")
        string expiryDate;          // Expiration date (e.g., "2028-12-01")
        address producer;           // Ethereum address of the manufacturer
        address currentOwner;       // Ethereum address currently holding custody
        bool isCertified;           // True once certified by JAKIM
        string halalCertRef;        // Off-chain JAKIM certificate reference (e.g., "JAKIM-MS1500-2026-0881")
        address certifiedBy;        // Ethereum address of the certifying Halal Authority
        BatchStatus status;         // Current supply chain lifecycle stage
        uint256 createdAt;          // Block timestamp when the batch was created
        bool exists;                // Internal flag to prevent duplicate batch IDs and invalid lookups
    }

    /// @dev Primary storage mapping from batchId to Batch struct
    mapping(string => Batch) private batches;

    // =========================================================================
    // 3. BLOCKCHAIN EVENTS (AUDIT TRAIL)
    // =========================================================================

    event RoleAssigned(string role, address indexed account);

    event BatchCreated(
        string batchId,
        string productName,
        address indexed producer,
        uint256 timestamp
    );

    event BatchCertified(
        string batchId,
        string halalCertRef,
        address indexed authority,
        uint256 timestamp
    );

    event BatchTransferred(
        string batchId,
        address indexed from,
        address indexed to,
        BatchStatus newStatus,
        uint256 timestamp
    );

    event StatusUpdated(
        string batchId,
        BatchStatus newStatus,
        address indexed updatedBy,
        uint256 timestamp
    );

    // =========================================================================
    // 4. CONSTRUCTOR
    // =========================================================================

    /// @notice Sets the contract deployer as the System Admin
    constructor() {
        admin = msg.sender;
    }

    // =========================================================================
    // 5. ROLE REGISTRATION FUNCTIONS (UC1 - SYSTEM ADMIN)
    // =========================================================================

    /// @notice Registers an Ethereum address as an authorized Producer
    function registerProducer(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        producers[_addr] = true;
        emit RoleAssigned("Producer", _addr);
    }

    /// @notice Registers an Ethereum address as an authorized Halal Authority (JAKIM)
    function registerHalalAuthority(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        halalAuthorities[_addr] = true;
        emit RoleAssigned("HalalAuthority", _addr);
    }

    /// @notice Registers an Ethereum address as an authorized Distributor
    function registerDistributor(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        distributors[_addr] = true;
        emit RoleAssigned("Distributor", _addr);
    }

    /// @notice Registers an Ethereum address as an authorized Retailer
    function registerRetailer(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        retailers[_addr] = true;
        emit RoleAssigned("Retailer", _addr);
    }

    // =========================================================================
    // 6. SUPPLY CHAIN LIFECYCLE FUNCTIONS (UC2 - UC7)
    // =========================================================================

    /**
     * @notice UC2: Registers a new product batch on-chain
     * @param _batchId Unique batch identifier
     * @param _productName Name/description of the supplement product
     * @param _mfgDate Manufacturing date string
     * @param _expDate Expiry date string
     */
    function createBatch(
        string calldata _batchId,
        string calldata _productName,
        string calldata _mfgDate,
        string calldata _expDate
    ) external onlyProducer {
        require(bytes(_batchId).length > 0, "Validation error: Batch ID cannot be empty");
        require(bytes(_productName).length > 0, "Validation error: Product name cannot be empty");
        require(!batches[_batchId].exists, "Validation error: Batch ID already exists");

        batches[_batchId] = Batch({
            batchId: _batchId,
            productName: _productName,
            manufacturingDate: _mfgDate,
            expiryDate: _expDate,
            producer: msg.sender,
            currentOwner: msg.sender,
            isCertified: false,
            halalCertRef: "",
            certifiedBy: address(0),
            status: BatchStatus.Created,
            createdAt: block.timestamp,
            exists: true
        });

        emit BatchCreated(_batchId, _productName, msg.sender, block.timestamp);
    }

    /**
     * @notice UC3: Certifies an existing batch with an official JAKIM Halal Certificate Reference
     * @param _batchId Target batch identifier
     * @param _halalCertRef Official off-chain Halal certificate reference number
     */
    function certifyBatch(
        string calldata _batchId,
        string calldata _halalCertRef
    ) external onlyHalalAuthority {
        require(batches[_batchId].exists, "Validation error: Batch does not exist");
        require(!batches[_batchId].isCertified, "Validation error: Batch is already certified");
        require(bytes(_halalCertRef).length > 0, "Validation error: Halal certificate reference cannot be empty");

        Batch storage batch = batches[_batchId];
        batch.isCertified = true;
        batch.halalCertRef = _halalCertRef;
        batch.certifiedBy = msg.sender;
        batch.status = BatchStatus.Certified;

        emit BatchCertified(_batchId, _halalCertRef, msg.sender, block.timestamp);
    }

    /**
     * @notice UC4: Transfers custody of a certified batch from Producer to a registered Distributor
     * @param _batchId Target batch identifier
     * @param _distributor Wallet address of the receiving Distributor
     */
    function transferToDistributor(
        string calldata _batchId,
        address _distributor
    ) external onlyProducer {
        require(batches[_batchId].exists, "Validation error: Batch does not exist");
        require(batches[_batchId].currentOwner == msg.sender, "Authorization error: Caller is not the current owner");
        require(batches[_batchId].isCertified, "Validation error: Batch must be Halal certified before transfer");
        require(batches[_batchId].status == BatchStatus.Certified, "Lifecycle error: Batch must be in Certified status");
        require(
            _distributor != address(0) && distributors[_distributor],
            "Validation error: Recipient is not a registered Distributor"
        );

        Batch storage batch = batches[_batchId];
        batch.currentOwner = _distributor;
        batch.status = BatchStatus.TransferredToDistributor;

        emit BatchTransferred(
            _batchId,
            msg.sender,
            _distributor,
            BatchStatus.TransferredToDistributor,
            block.timestamp
        );
    }

    /**
     * @notice UC5: Updates shipment status to InTransit once the Distributor begins transport
     * @param _batchId Target batch identifier
     */
    function updateStatusInTransit(string calldata _batchId) external onlyDistributor {
        require(batches[_batchId].exists, "Validation error: Batch does not exist");
        require(batches[_batchId].currentOwner == msg.sender, "Authorization error: Caller is not the current owner");
        require(
            batches[_batchId].status == BatchStatus.TransferredToDistributor,
            "Lifecycle error: Batch must be in TransferredToDistributor status"
        );

        batches[_batchId].status = BatchStatus.InTransit;

        emit StatusUpdated(_batchId, BatchStatus.InTransit, msg.sender, block.timestamp);
    }

    /**
     * @notice UC6: Transfers custody of an in-transit batch from Distributor to a registered Retailer
     * @param _batchId Target batch identifier
     * @param _retailer Wallet address of the receiving Retailer (Pharmacy)
     */
    function transferToRetailer(
        string calldata _batchId,
        address _retailer
    ) external onlyDistributor {
        require(batches[_batchId].exists, "Validation error: Batch does not exist");
        require(batches[_batchId].currentOwner == msg.sender, "Authorization error: Caller is not the current owner");
        require(
            batches[_batchId].status == BatchStatus.InTransit,
            "Lifecycle error: Batch must be InTransit before transferring to Retailer"
        );
        require(
            _retailer != address(0) && retailers[_retailer],
            "Validation error: Recipient is not a registered Retailer"
        );

        Batch storage batch = batches[_batchId];
        batch.currentOwner = _retailer;
        batch.status = BatchStatus.TransferredToRetailer;

        emit BatchTransferred(
            _batchId,
            msg.sender,
            _retailer,
            BatchStatus.TransferredToRetailer,
            block.timestamp
        );
    }

    /**
     * @notice UC7: Confirms receipt at the pharmacy and updates status to AtRetailer
     * @param _batchId Target batch identifier
     */
    function updateStatusAtRetailer(string calldata _batchId) external onlyRetailer {
        require(batches[_batchId].exists, "Validation error: Batch does not exist");
        require(batches[_batchId].currentOwner == msg.sender, "Authorization error: Caller is not the current owner");
        require(
            batches[_batchId].status == BatchStatus.TransferredToRetailer,
            "Lifecycle error: Batch must be in TransferredToRetailer status"
        );

        batches[_batchId].status = BatchStatus.AtRetailer;

        emit StatusUpdated(_batchId, BatchStatus.AtRetailer, msg.sender, block.timestamp);
    }

    // =========================================================================
    // 7. PUBLIC VERIFICATION FUNCTION (UC8 - CONSUMERS & STAKEHOLDERS)
    // =========================================================================

    /**
     * @notice UC8: Retrieves full batch details and halal certification status for public verification
     * @param _batchId Target batch identifier
     * @return Full Batch struct containing product, certification, ownership, and status details
     */
    function getBatch(string memory _batchId) public view returns (Batch memory) {
        require(batches[_batchId].exists, "Validation error: Batch does not exist");
        return batches[_batchId];
    }
}