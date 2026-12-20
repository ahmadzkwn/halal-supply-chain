// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title HalalSupplyChain
 * @author Group BloxChain (BICS 4336 / CSCI 4312 - IIUM)
 * @notice Tracks Halal Omega-3 softgel supplement batches across a 4-tier supply chain
 *         (Producer -> JAKIM Halal Authority -> Distributor -> Retailer) with role-based
 *         access control, strict lifecycle validation, and tamper-proof event logging.
 *         The System Admin can also revoke roles, remove a stakeholder wallet entirely,
 *         reassign custody of batches stranded with a removed wallet, and hand the admin
 *         role to another wallet (two-step: propose, then the new wallet accepts).
 */
contract HalalSupplyChain {
    // =========================================================================
    // 1. STAKEHOLDER ROLES & ACCESS CONTROL
    // =========================================================================

    /// @notice System Admin (initially the contract deployer) authorized to manage stakeholder roles
    address public admin;

    /// @notice Wallet nominated to become System Admin; it must call acceptAdmin() to take over
    address public pendingAdmin;

    /// @notice Role mappings for authorized supply chain participants
    mapping(address => bool) public producers;
    mapping(address => bool) public halalAuthorities;
    mapping(address => bool) public distributors;
    mapping(address => bool) public retailers;

    /// @notice Block timestamp of the most recent revocation of a Halal Authority (0 = never revoked).
    /// @dev A revoked wallet can no longer certify, so every certificate it issued predates this time
    ///      and stays valid. Verifiers use this to tell a retired JAKIM wallet from an unknown one.
    mapping(address => uint256) public authorityRevokedAt;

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

    event RoleRevoked(string role, address indexed account);

    event AdminTransferStarted(address indexed currentAdmin, address indexed pendingAdmin);

    event AdminTransferCancelled(address indexed currentAdmin, address indexed cancelledAdmin);

    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    event CustodyReassigned(
        string batchId,
        address indexed from,
        address indexed to,
        address indexed admin,
        uint256 timestamp
    );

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
        emit AdminTransferred(address(0), msg.sender);
    }

    // =========================================================================
    // 5. ROLE REGISTRATION FUNCTIONS (UC1 - SYSTEM ADMIN)
    // =========================================================================

    /// @notice Registers an Ethereum address as an authorized Producer
    function registerProducer(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        require(!producers[_addr], "Validation error: Address is already a registered Producer");
        producers[_addr] = true;
        emit RoleAssigned("Producer", _addr);
    }

    /// @notice Registers an Ethereum address as an authorized Halal Authority (JAKIM)
    function registerHalalAuthority(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        require(!halalAuthorities[_addr], "Validation error: Address is already a registered Halal Authority");
        halalAuthorities[_addr] = true;
        emit RoleAssigned("HalalAuthority", _addr);
    }

    /// @notice Registers an Ethereum address as an authorized Distributor
    function registerDistributor(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        require(!distributors[_addr], "Validation error: Address is already a registered Distributor");
        distributors[_addr] = true;
        emit RoleAssigned("Distributor", _addr);
    }

    /// @notice Registers an Ethereum address as an authorized Retailer
    function registerRetailer(address _addr) external onlyAdmin {
        require(_addr != address(0), "Invalid address: Zero address not allowed");
        require(!retailers[_addr], "Validation error: Address is already a registered Retailer");
        retailers[_addr] = true;
        emit RoleAssigned("Retailer", _addr);
    }

    // =========================================================================
    // 5b. ROLE REVOCATION & WALLET REMOVAL (UC1 - SYSTEM ADMIN)
    // =========================================================================

    /// @notice Revokes the Producer role from an address
    function revokeProducer(address _addr) external onlyAdmin {
        require(producers[_addr], "Validation error: Address is not a registered Producer");
        _revokeProducer(_addr);
    }

    /// @notice Revokes the Halal Authority role from an address; certificates it already issued stay valid
    function revokeHalalAuthority(address _addr) external onlyAdmin {
        require(halalAuthorities[_addr], "Validation error: Address is not a registered Halal Authority");
        _revokeHalalAuthority(_addr);
    }

    /// @notice Revokes the Distributor role from an address
    function revokeDistributor(address _addr) external onlyAdmin {
        require(distributors[_addr], "Validation error: Address is not a registered Distributor");
        _revokeDistributor(_addr);
    }

    /// @notice Revokes the Retailer role from an address
    function revokeRetailer(address _addr) external onlyAdmin {
        require(retailers[_addr], "Validation error: Address is not a registered Retailer");
        _revokeRetailer(_addr);
    }

    /**
     * @notice Removes a stakeholder wallet entirely by revoking every role it holds.
     * @dev Batches the wallet still holds keep it as currentOwner; use reassignCustody() to move them.
     */
    function removeStakeholder(address _addr) external onlyAdmin {
        require(
            producers[_addr] || halalAuthorities[_addr] || distributors[_addr] || retailers[_addr],
            "Validation error: Address holds no stakeholder role"
        );
        if (producers[_addr]) _revokeProducer(_addr);
        if (halalAuthorities[_addr]) _revokeHalalAuthority(_addr);
        if (distributors[_addr]) _revokeDistributor(_addr);
        if (retailers[_addr]) _revokeRetailer(_addr);
    }

    function _revokeProducer(address _addr) private {
        producers[_addr] = false;
        emit RoleRevoked("Producer", _addr);
    }

    function _revokeHalalAuthority(address _addr) private {
        halalAuthorities[_addr] = false;
        authorityRevokedAt[_addr] = block.timestamp;
        emit RoleRevoked("HalalAuthority", _addr);
    }

    function _revokeDistributor(address _addr) private {
        distributors[_addr] = false;
        emit RoleRevoked("Distributor", _addr);
    }

    function _revokeRetailer(address _addr) private {
        retailers[_addr] = false;
        emit RoleRevoked("Retailer", _addr);
    }

    // =========================================================================
    // 5c. CUSTODY RECOVERY (UC1 - SYSTEM ADMIN)
    // =========================================================================

    /**
     * @notice Moves a batch stranded with a wallet that lost its role to another registered stakeholder.
     * @dev Only allowed once the current holder no longer holds the role its lifecycle stage needs,
     *      so the admin cannot take custody away from an active stakeholder. The status does not change.
     * @param _batchId Target batch identifier
     * @param _newOwner Registered Producer / Distributor / Retailer (matching the batch's stage)
     */
    function reassignCustody(string calldata _batchId, address _newOwner) external onlyAdmin {
        require(batches[_batchId].exists, "Validation error: Batch does not exist");
        Batch storage batch = batches[_batchId];
        mapping(address => bool) storage stageRole = _custodyRole(batch.status);
        require(
            !stageRole[batch.currentOwner],
            "Authorization error: Current holder still holds the role for this stage"
        );
        require(
            _newOwner != address(0) && stageRole[_newOwner],
            "Validation error: New holder does not hold the role for this stage"
        );

        address previousOwner = batch.currentOwner;
        batch.currentOwner = _newOwner;

        emit CustodyReassigned(_batchId, previousOwner, _newOwner, msg.sender, block.timestamp);
    }

    /// @dev Role that must hold custody at each lifecycle stage
    function _custodyRole(BatchStatus _status) private view returns (mapping(address => bool) storage) {
        if (_status == BatchStatus.Created || _status == BatchStatus.Certified) return producers;
        if (_status == BatchStatus.TransferredToDistributor || _status == BatchStatus.InTransit) return distributors;
        return retailers;
    }

    // =========================================================================
    // 5d. ADMIN HANDOVER (TWO-STEP)
    // =========================================================================

    /**
     * @notice Step 1: nominates a new System Admin. Nothing changes until that wallet calls acceptAdmin(),
     *         so a mistyped address cannot lock the contract. Calling again replaces the nominee.
     */
    function transferAdmin(address _newAdmin) external onlyAdmin {
        require(_newAdmin != address(0), "Invalid address: Zero address not allowed");
        require(_newAdmin != admin, "Validation error: Address is already the System Admin");
        pendingAdmin = _newAdmin;
        emit AdminTransferStarted(admin, _newAdmin);
    }

    /// @notice Withdraws a pending admin nomination
    function cancelAdminTransfer() external onlyAdmin {
        require(pendingAdmin != address(0), "Validation error: No admin transfer is pending");
        address cancelled = pendingAdmin;
        pendingAdmin = address(0);
        emit AdminTransferCancelled(admin, cancelled);
    }

    /// @notice Step 2: the nominated wallet accepts and becomes System Admin; the previous admin loses access
    function acceptAdmin() external {
        require(msg.sender == pendingAdmin, "Access denied: Caller is not the pending System Admin");
        address previous = admin;
        admin = msg.sender;
        pendingAdmin = address(0);
        emit AdminTransferred(previous, msg.sender);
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