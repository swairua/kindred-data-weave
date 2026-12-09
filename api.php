<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

// CORS headers - use specific origin instead of * when credentials are involved
$allowed_origins = [
    'https://lab.wayrus.co.ke',
    'https://kindred-data-weave.onrender.com',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://localhost:8080',
];

$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if (in_array($origin, $allowed_origins, true)) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Credentials: true');
} elseif ($origin) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Credentials: true');
}

header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Session-Token');
header('Access-Control-Expose-Headers: X-Session-Token');
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
// Deployment marker: change with each api.php release to confirm what is live.
header('X-Kindred-API-Version: 2026-12-09-drafts1');

// Initialize custom session handler. The handler shares the request's single
// database connection (see db()): opening a second connection per request
// doubled concurrent usage and tripped the host's max_user_connections cap
// under parallel page loads.
$sessionDb = db();

// Custom session handler using database
class DatabaseSessionHandler implements SessionHandlerInterface
{
    private mysqli $conn;

    public function __construct(mysqli $conn)
    {
        $this->conn = $conn;
    }

    public function open(string $path, string $name): bool
    {
        return true;
    }

    public function close(): bool
    {
        return true;
    }

    public function read(string $id): string|false
    {
        try {
            $sql = "SELECT session_data FROM `sessions` WHERE session_id = ? AND expires_at > NOW() LIMIT 1";
            $stmt = $this->conn->prepare($sql);
            if (!$stmt) {
                return false;
            }

            $stmt->bind_param('s', $id);
            $stmt->execute();
            $result = $stmt->get_result();
            $row = $result->fetch_assoc();
            $stmt->close();

            return $row['session_data'] ?? '';
        } catch (Exception $e) {
            error_log('Session read failed (' . get_class($e) . ')');
            return false;
        }
    }

    public function write(string $id, string $data): bool
    {
        try {
            // Read user_id from $_SESSION directly (PHP session data uses custom serialization)
            $userId = null;
            $tempData = $_SESSION ?? [];
            if (isset($tempData['user_id'])) {
                $userId = (int) $tempData['user_id'];
            }

            // Use NULL for unauthenticated sessions (user_id is nullable)
            if ($userId !== null) {
                $sql = "INSERT INTO `sessions` (session_id, session_data, expires_at, updated_at, user_id)
                        VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 30 MINUTE), NOW(), ?)
                        ON DUPLICATE KEY UPDATE session_data = ?, updated_at = NOW(), expires_at = DATE_ADD(NOW(), INTERVAL 30 MINUTE), user_id = ?";
                $stmt = $this->conn->prepare($sql);
                if (!$stmt) return false;
                $stmt->bind_param('ssisi', $id, $data, $userId, $data, $userId);
            } else {
                // Deliberately does NOT clear a stored user_id on update. This branch also runs
                // when read() failed - for example on a transient database error - and
                // clobbering user_id there would silently sign the user out. Signing out goes
                // through destroy(), which deletes the row outright.
                $sql = "INSERT INTO `sessions` (session_id, session_data, expires_at, updated_at, user_id)
                        VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 30 MINUTE), NOW(), NULL)
                        ON DUPLICATE KEY UPDATE session_data = ?, updated_at = NOW(), expires_at = DATE_ADD(NOW(), INTERVAL 30 MINUTE)";
                $stmt = $this->conn->prepare($sql);
                if (!$stmt) return false;
                $stmt->bind_param('sss', $id, $data, $data);
            }

            $stmt->execute();
            $stmt->close();

            return true;
        } catch (Exception $e) {
            error_log('Session write failed (' . get_class($e) . ')');
            return false;
        }
    }

    public function destroy(string $id): bool
    {
        try {
            $sql = "DELETE FROM `sessions` WHERE session_id = ?";
            $stmt = $this->conn->prepare($sql);
            if (!$stmt) {
                return false;
            }

            $stmt->bind_param('s', $id);
            $stmt->execute();
            $stmt->close();

            return true;
        } catch (Exception $e) {
            error_log('Session destroy failed (' . get_class($e) . ')');
            return false;
        }
    }

    public function gc(int $max_lifetime): int|false
    {
        try {
            $sql = "DELETE FROM `sessions` WHERE expires_at < NOW()";
            $this->conn->query($sql);
            return $this->conn->affected_rows;
        } catch (Exception $e) {
            error_log('Session cleanup failed (' . get_class($e) . ')');
            return false;
        }
    }
}

// Session configuration
// Allow insecure cookies in development (localhost)
$isLocalhost = strpos($_SERVER['HTTP_HOST'] ?? '', 'localhost') === 0 ||
               strpos($_SERVER['HTTP_HOST'] ?? '', '127.0.0.1') === 0;

session_set_cookie_params([
    'httponly' => true,
    'samesite' => 'None',
    'secure' => !$isLocalhost, // Allow insecure cookies for localhost development
]);

// Initialize custom session handler. The handler shares the request's single
// database connection (see db()): opening a second connection per request
// doubled concurrent usage and tripped the host's max_user_connections cap
// under parallel page loads.
$sessionDb = db();
$sessionHandler = new DatabaseSessionHandler($sessionDb);
session_set_save_handler($sessionHandler, true);

// Restore session from X-Session-Token header (cross-origin cookie alternative)
$incomingToken = $_SERVER['HTTP_X_SESSION_TOKEN'] ?? '';
if ($incomingToken && preg_match('/^[a-zA-Z0-9,-]{22,256}$/', $incomingToken)) {
    session_id($incomingToken);
}
session_start();

// Refresh session expiry on every request to keep active sessions alive.
// Reuses the shared session connection: no second connect here, and no
// close — PHP releases the shared connection at request shutdown.
if (isset($_SESSION['user_id'])) {
    $sessionId = session_id();
    $refreshSql = "UPDATE `sessions` SET expires_at = DATE_ADD(NOW(), INTERVAL 30 MINUTE) WHERE session_id = ?";
    $refreshStmt = $sessionDb->prepare($refreshSql);
    if ($refreshStmt) {
        $refreshStmt->bind_param('s', $sessionId);
        $refreshStmt->execute();
        $refreshStmt->close();
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    // CORS preflight response - headers are already set above
    http_response_code(200);
    exit;
}

mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);

const ALLOWED_TABLES = [
    'projects' => true,
    'test_definitions' => true,
    'test_results' => true,
    'atterberg_instances' => true,
    'atterberg_rows' => true,
    'admin_images' => true,
    'admin_images_audit' => true,
    'users' => true,
    'user_allowed_tables' => true,
    'company_info' => true,
    'organisation_details' => true,
    'billing_settings' => true,
    'automation_settings' => true,
    'policy_settings' => true,
    'workflow_settings' => true,
    'compliance_settings' => true,
    'audit_log' => true,
    'connectivity_settings' => true,
    'integrations' => true,
    'compressive_tests' => true,
    'compressive_cubes' => true,
  'reception_consignments' => true,
  'lab_reference_sequences' => true,
  'reception_field_definitions' => true,
  'reception_photos' => true,
  'storage_locations' => true,
  'equipment' => true,
];

function apiLogAction(): string
{
    $body = is_array($GLOBALS['body'] ?? null) ? $GLOBALS['body'] : [];
    $action = strtolower((string) ($_GET['action'] ?? $_POST['action'] ?? ($body['action'] ?? ($GLOBALS['action'] ?? ''))));
    if ($action === '') {
        // Bare hits / probes with no action at all - not the same as an invalid action.
        return 'none';
    }
    return preg_match('/^[a-z0-9_-]{1,64}$/', $action) === 1 ? $action : 'unknown';
}

/**
 * Whether a 4xx response is worth writing to the error log.
 *
 * A 401 is the designed answer to "is this request authenticated?". The client polls
 * action=me every few minutes to refresh the session, and every list request made while
 * signed out is answered with 401 as well. Logging those as "API error response" buried
 * genuine failures - a real 500 was invisible in a stream of routine 401s.
 *
 * So a 401 is only an error when the request arrived *with* a session: that means the
 * session exists but was rejected, which is a real fault rather than a normal sign-out.
 * Every other 4xx, and every 5xx, is still logged.
 */
function shouldLogApiError(int $status): bool
{
    if ($status < 400) {
        return false;
    }
    if ($status !== 401) {
        return true;
    }
    return isset($_SESSION['user_id']);
}

function respond(array $payload, int $status = 200, ?string $logContext = null): never
{
    if (shouldLogApiError($status)) {
        $line = sprintf('API error response: status=%d, action=%s', $status, apiLogAction());
        // Include the caller's IP and the request target so probe traffic can be
        // distinguished from same-action app bugs. The request body is never logged
        // (it can carry passwords and tokens); the URI is capped at 200 chars.
        $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '-');
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? '-'));
        $uri = str_replace(["\r", "\n"], '', (string) ($_SERVER['REQUEST_URI'] ?? ''));
        $uri = substr($uri, 0, 200);
        $line .= sprintf(' remote=%s method=%s uri="%s"', $ip, $method, $uri);
        if ($logContext !== null && $logContext !== '') {
            $line .= ' ' . $logContext;
        }
        error_log($line);
    }

    if (session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }

    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

/**
 * Check if a user has permission to access a specific table.
 * 
 * Implements the whitelist permission model:
 * - By default, users have NO access to any tables
 * - Admins must explicitly grant access to each table
 * - Admin user (id=1) has access to ALL tables
 * - Admin tables (users, user_allowed_tables) are accessible by any authenticated user
 * 
 * @param mysqli $conn Database connection
 * @param int $userId The user ID to check permissions for
 * @param string $tableName The table name to check access to
 * @return bool true if the user has access, false otherwise
 */
function hasTablePermission(mysqli $conn, int $userId, string $tableName): bool
{
    // Admin user (id=1) has access to ALL tables
    if ($userId === 1) {
        return true;
    }

    // Admin tables are accessible by any authenticated user
    $adminTables = ['users', 'user_allowed_tables'];
    if (in_array($tableName, $adminTables, true)) {
        return true;
    }

    // Check if user has explicit permission to access this table
    $sql = "SELECT COUNT(*) as count FROM user_allowed_tables WHERE user_id = ? AND table_name = ?";
    $stmt = $conn->prepare($sql);
    if (!$stmt) {
        error_log("Permission check failed: Unable to prepare statement");
        return false;
    }

    $stmt->bind_param('is', $userId, $tableName);
    $stmt->execute();
    $result = $stmt->get_result();
    $row = $result->fetch_assoc();
    $stmt->close();

    return (bool) ($row['count'] > 0);
}

/**
 * Log an audit entry to the audit_log table
 * 
 * @param mysqli $conn Database connection
 * @param array $data Audit entry data
 * @return bool true if logged successfully
 */
function logAuditEntry(mysqli $conn, array $data): bool
{
    $sql = "INSERT INTO `audit_log` 
        (`company_id`, `user_id`, `action`, `entity_type`, `entity_id`, `changes`, `ip_address`, `user_agent`, `user_name`) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";
    
    $stmt = $conn->prepare($sql);
    if (!$stmt) {
        error_log("Audit log: Prepare failed: " . $conn->error);
        return false;
    }
    
    $companyId = $data['company_id'] ?? 1;
    $userId = $data['user_id'] ?? null;
    $action = $data['action'] ?? 'unknown';
    $entityType = $data['entity_type'] ?? null;
    $entityId = $data['entity_id'] ?? null;
    $changes = ($data['changes'] ?? null) !== null ? json_encode($data['changes']) : null;
    $ipAddress = $data['ip_address'] ?? ($_SERVER['REMOTE_ADDR'] ?? null);
    $userAgent = $data['user_agent'] ?? ($_SERVER['HTTP_USER_AGENT'] ?? null);
    $userName = $data['user_name'] ?? null;
    
    $stmt->bind_param('iisssssss', $companyId, $userId, $action, $entityType, $entityId, $changes, $ipAddress, $userAgent, $userName);
    
    $success = $stmt->execute();
    if (!$success) {
        error_log("Audit log: Execute failed: " . $stmt->error);
    }
    $stmt->close();
    
    return $success;
}

/**
 * Get client IP address (handles proxies)
 */
function getClientIp(): string
{
    if (!empty($_SERVER['HTTP_CLIENT_IP'])) {
        return $_SERVER['HTTP_CLIENT_IP'];
    }
    if (!empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
        return explode(',', $_SERVER['HTTP_X_FORWARDED_FOR'])[0];
    }
    return $_SERVER['REMOTE_ADDR'] ?? 'unknown';
}

/**
 * Log user login
 */
function logLogin(mysqli $conn, int $userId, string $userName): void
{
    logAuditEntry($conn, [
        'user_id' => $userId,
        'action' => "User logged in: {$userName} (ID: {$userId})",
        'entity_type' => 'session',
        'ip_address' => getClientIp(),
        'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? '',
        'user_name' => $userName,
    ]);
}

/**
 * Log user logout
 */
function logLogout(mysqli $conn, int $userId, string $userName): void
{
    logAuditEntry($conn, [
        'user_id' => $userId,
        'action' => "User logged out: {$userName} (ID: {$userId})",
        'entity_type' => 'session',
        'ip_address' => getClientIp(),
        'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? '',
        'user_name' => $userName,
    ]);
}

/**
 * Log CRUD operations
 */
function logCrudOperation(mysqli $conn, string $action, string $entityType, ?int $entityId, int $userId, string $userName, ?array $changes = null): void
{
    logAuditEntry($conn, [
        'user_id' => $userId,
        'action' => $action, // create, update, delete
        'entity_type' => $entityType,
        'entity_id' => $entityId,
        'changes' => $changes,
        'ip_address' => getClientIp(),
        'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? '',
        'user_name' => $userName,
    ]);
}

/**
 * Log image operations
 */
function logImageOperation(mysqli $conn, string $action, string $imageType, int $imageId, string $fileName, int $userId, string $userName): void
{
    logAuditEntry($conn, [
        'user_id' => $userId,
        'action' => $action, // upload, delete, update
        'entity_type' => 'image',
        'entity_id' => $imageId,
        'changes' => ['image_type' => $imageType, 'file_name' => $fileName],
        'ip_address' => getClientIp(),
        'user_agent' => $_SERVER['HTTP_USER_AGENT'] ?? '',
        'user_name' => $userName,
    ]);
}

const AUDIT_REDACTED_COLUMNS = ['password', 'password_hash', 'token', 'session_token', 'secret'];

function redactAuditRecord(array $record): array
{
    foreach ($record as $column => $value) {
        if (in_array(strtolower((string) $column), AUDIT_REDACTED_COLUMNS, true)) {
            $record[$column] = '[redacted]';
        }
    }

    return $record;
}

function hashPassword(string $password): string
{
    return password_hash($password, PASSWORD_DEFAULT);
}

function verifyPassword(string $password, string $hash): bool
{
    return password_verify($password, $hash);
}

function getCurrentUser(mysqli $conn): ?array
{
    if (!isset($_SESSION['user_id'])) {
        return null;
    }

    $userId = (int) $_SESSION['user_id'];

    // Fetch user from database to verify they still exist and get their details
    $sql = "SELECT id, email, name FROM `users` WHERE id = ? LIMIT 1";
    $stmt = $conn->prepare($sql);
    if (!$stmt) {
        return null;
    }

    $stmt->bind_param('i', $userId);
    $stmt->execute();
    $result = $stmt->get_result();
    $row = $result->fetch_assoc();
    $stmt->close();

    if (!$row) {
        session_destroy();
        return null;
    }

    return [
        'id' => (int) $row['id'],
        'email' => $row['email'],
        'name' => $row['name'],
    ];
}

function requireAuth(mysqli $conn): ?array
{
    $user = getCurrentUser($conn);
    if (!$user) {
        respond(['error' => 'Unauthorized'], 401);
    }
    return $user;
}

/**
 * Read one value from config/database.php, when that file exists.
 *
 * The file returns an array of overrides. It is optional and must stay out of
 * version control when it holds credentials, so every lookup is defensive: a
 * missing file, a file that does not return an array, or a missing key all
 * fall back to the caller's default.
 *
 * The result is cached per request because db() is called on every request and
 * the file is read from disk.
 */
function dbConfigValue(string $key)
{
    static $config = null;

    if ($config === null) {
        $config = [];
        // The local override comes first so it wins over the committed template.
        $candidates = [
            __DIR__ . '/config/database.local.php',
            __DIR__ . '/config/database.php',
        ];
        foreach ($candidates as $path) {
            if (!is_readable($path)) {
                continue;
            }
            /** @psalm-suppress UnresolvableInclude */
            $loaded = require $path;
            if (is_array($loaded)) {
                $config = array_merge($config, $loaded);
            }
        }
    }

    return $config[$key] ?? null;
}

function db(): mysqli
{
    static $instance = null;
    if ($instance instanceof mysqli) {
        return $instance;
    }

    // Support environment variables for remote database configuration
    $host = getenv('DB_HOST') ?: (dbConfigValue('host') ?: 'localhost');
    $user = getenv('DB_USER') ?: (dbConfigValue('user') ?: 'wayrusc1_labdatacraft');
    $pass = getenv('DB_PASS') ?: (dbConfigValue('pass') ?: 'Sirgeorge.12');
    $name = getenv('DB_NAME') ?: (dbConfigValue('name') ?: 'wayrusc1_labdatacraft');

    // The port is not always the MySQL default. The local XAMPP MariaDB service
    // listens on 3308, while the production host (lab.wayrus.co.ke) uses the
    // standard 3306. Resolve it as:
    //   1. DB_PORT from the environment  (explicit override, always wins)
    //   2. the "port" entry of config/database.php, when that file exists
    //   3. 3308 for a local host, 3306 for a remote one
    $isLocalHost = in_array(
        strtolower((string) parse_url($host, PHP_URL_HOST) ?: $host),
        ['localhost', '127.0.0.1', '::1', ''],
        true
    );
    $port = (int) (getenv('DB_PORT') ?: 0);
    if ($port <= 0) {
        $port = (int) (dbConfigValue('port') ?: 3306);
    }

    try {
        $instance = new mysqli($host, $user, $pass, $name, $port);
    } catch (mysqli_sql_exception $connectError) {
        // Shared hosting caps concurrent connections per user; when the cap
        // is hit PHP 8 throws here. Answer JSON 503 (retryable) instead of an
        // uncaught fatal whose HTML page the client cannot parse.
        error_log('Database connection failed: ' . $connectError->getMessage());
        header('Retry-After: 5');
        respond([
            'error' => 'Database temporarily unavailable',
            'message' => 'Database temporarily unavailable — please retry in a few seconds.',
            'retryable' => true,
        ], 503);
    }

    if ($instance->connect_error) {
        error_log('Database connection failed');
        header('Retry-After: 5');
        respond([
            'error' => 'Database temporarily unavailable',
            'message' => 'Database temporarily unavailable — please retry in a few seconds.',
            'retryable' => true,
        ], 503);
    }

    $instance->set_charset('utf8mb4');

    return $instance;
}

function requestBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }

    $decoded = json_decode($raw, true);
    if (json_last_error() === JSON_ERROR_NONE && is_array($decoded)) {
        return $decoded;
    }

    parse_str($raw, $parsed);
    return is_array($parsed) ? $parsed : [];
}

function tableName(array $input): string
{
    $table = trim((string) ($input['table'] ?? $_GET['table'] ?? $_POST['table'] ?? $_REQUEST['table'] ?? ''));

    // Normalize table name to lowercase for consistency
    $table = strtolower($table);

    if ($table === '' || !preg_match('/^[a-zA-Z0-9_]+$/', $table) || !isset(ALLOWED_TABLES[$table])) {
        respond(['error' => 'Invalid or unsupported table'], 400);
    }

    return $table;
}

function columnSchema(mysqli $conn, string $table): array
{
    $columns = [];
    $primaryKey = null;
    $autoIncrement = [];

    $result = $conn->query("SHOW COLUMNS FROM `$table`");
    while ($row = $result->fetch_assoc()) {
        $columns[$row['Field']] = $row;
        if (($row['Key'] ?? '') === 'PRI') {
            $primaryKey = $row['Field'];
        }
        if (str_contains((string) ($row['Extra'] ?? ''), 'auto_increment')) {
            $autoIncrement[] = $row['Field'];
        }
    }

    return [
        'columns' => $columns,
        'primaryKey' => $primaryKey,
        'autoIncrement' => $autoIncrement,
    ];
}

function bindParams(mysqli_stmt $stmt, string $types, array $params): void
{
    $references = [$types];
    foreach ($params as $key => $value) {
        $references[$key + 1] = &$params[$key];
    }
    call_user_func_array([$stmt, 'bind_param'], $references);
}

function normalizeValue(mixed $value): mixed
{
    if (is_array($value) || is_object($value)) {
        return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    return $value;
}

/**
 * Parse the `filter` query param the API client sends as `column=value`
 * (optionally comma-separated, e.g. `project_id=11,status=submitted`).
 *
 * Only columns that genuinely exist on the requested table are honoured, so
 * callers can never reach unexpected columns, and every value is returned
 * separately for bound placeholders - the filter string itself never goes
 * into the SQL. Aliases must match the quoting used by the owning query
 * (`tr` for the test_results JOIN, the bare table everywhere else).
 */
function listFilterConditions(array $schema, string $columnPrefix): array
{
    $raw = trim((string) ($_GET['filter'] ?? ''));
    if ($raw === '') {
        return ['conditions' => [], 'values' => []];
    }

    $conditions = [];
    $values = [];
    foreach (explode(',', $raw) as $pair) {
        $pair = trim($pair);
        if ($pair === '' || !str_contains($pair, '=')) {
            continue;
        }
        [$column, $value] = explode('=', $pair, 2);
        $column = strtolower(trim($column));
        $value = trim($value);
        if ($column === '' || !isset($schema['columns'][$column])) {
            continue;
        }
        $conditions[] = "{$columnPrefix}`$column` = ?";
        $values[] = $value;
    }

    return ['conditions' => $conditions, 'values' => $values];
}

function hydrateRow(array $row): array
{
    foreach ($row as $key => $value) {
        if (!is_string($value) || !str_ends_with($key, '_json')) {
            continue;
        }

        $decoded = json_decode($value, true);
        if (json_last_error() === JSON_ERROR_NONE) {
            $row[$key] = $decoded;
        }
    }

    return $row;
}

function filteredPayload(array $input): array
{
    $payload = $input['data'] ?? $input['payload'] ?? $input;

    if (!is_array($payload)) {
        return [];
    }

    unset(
        $payload['action'],
        $payload['table'],
        $payload['id'],
        $payload['limit'],
        $payload['offset'],
        $payload['orderBy'],
        $payload['direction']
    );

    return $payload;
}

function logAuditSave(
    mysqli $conn,
    int $testResultId,
    int $userId,
    string $status,
    int $dataPoints = 0,
    string $testKey = 'atterberg',
    ?string $errorMessage = null
): bool {
    try {
        // Check if table exists first
        $tableCheck = $conn->query("SELECT 1 FROM atterberg_save_audit LIMIT 1");
        if ($tableCheck === false) {
            error_log('Audit table is unavailable');
            return false;
        }

        $sql = "INSERT INTO atterberg_save_audit
                (test_result_id, user_id, status, data_points, test_key, error_message)
                VALUES (?, ?, ?, ?, ?, ?)";

        $stmt = $conn->prepare($sql);
        if (!$stmt) {
            error_log('Audit insert preparation failed');
            return false;
        }

        $stmt->bind_param('iisiss', $testResultId, $userId, $status, $dataPoints, $testKey, $errorMessage);

        if (!$stmt->execute()) {
            error_log('Audit insert failed');
            $stmt->close();
            return false;
        }

        $stmt->close();
        return true;
    } catch (Throwable $e) {
        error_log('Audit insert failed (' . get_class($e) . ')');
        return false;
    }
}

function updateAuditSaveCompletion(
    mysqli $conn,
    int $testResultId,
    string $newStatus,
    ?string $errorMessage = null
): bool {
    $sql = "UPDATE atterberg_save_audit
            SET status = ?, error_message = ?, completed_at = NOW()
            WHERE test_result_id = ?
            ORDER BY created_at DESC
            LIMIT 1";

    $stmt = $conn->prepare($sql);
    if (!$stmt) {
        error_log('Audit update preparation failed');
        return false;
    }

    $stmt->bind_param('ssi', $newStatus, $errorMessage, $testResultId);

    if (!$stmt->execute()) {
        error_log('Audit update failed');
        $stmt->close();
        return false;
    }

    $stmt->close();
    return true;
}

try {
    $conn = db();
    $body = requestBody();
    $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    $action = strtolower((string) ($_GET['action'] ?? $body['action'] ?? ''));

    // ============= AUTHENTICATION ENDPOINTS =============

    if ($action === 'register') {
        $email = trim((string) ($body['email'] ?? ''));
        $password = (string) ($body['password'] ?? '');
        $name = trim((string) ($body['name'] ?? ''));

        if (!$email || !$password || !$name) {
            respond(['error' => 'Missing required fields: email, password, name'], 400);
        }

        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            respond(['error' => 'Invalid email format'], 400);
        }

        // Check if user already exists
        $checkStmt = $conn->prepare("SELECT id FROM `users` WHERE email = ? LIMIT 1");
        $checkStmt->bind_param('s', $email);
        $checkStmt->execute();
        if ($checkStmt->get_result()->fetch_assoc()) {
            respond(['error' => 'Email already registered'], 409);
        }
        $checkStmt->close();

        // Hash password and create user
        $hashedPassword = hashPassword($password);
        $insertStmt = $conn->prepare("INSERT INTO `users` (email, password, name) VALUES (?, ?, ?)");
        $insertStmt->bind_param('sss', $email, $hashedPassword, $name);

        if (!$insertStmt->execute()) {
            respond(['error' => 'Failed to create user'], 500);
        }

        $userId = $conn->insert_id;
        $insertStmt->close();

        // Create session - just set the user_id and let the session handler save it
        $_SESSION['user_id'] = $userId;

        // CRITICAL: Force session to be written to database before responding
        session_write_close();

        respond([
            'message' => 'User registered and logged in',
            'user_id' => $userId,
            'user' => [
                'id' => $userId,
                'email' => $email,
                'name' => $name,
            ],
        ], 201);
    }

    if ($action === 'login') {
        $email = trim((string) ($body['email'] ?? ''));
        $password = (string) ($body['password'] ?? '');

        if (!$email || !$password) {
            respond(['error' => 'Missing email or password'], 400);
        }

        // Fetch user by email
        $userStmt = $conn->prepare("SELECT id, password, email, name FROM `users` WHERE email = ? LIMIT 1");
        $userStmt->bind_param('s', $email);
        $userStmt->execute();
        $userRow = $userStmt->get_result()->fetch_assoc();
        $userStmt->close();

        if (!$userRow || !verifyPassword($password, (string) $userRow['password'])) {
            respond(['error' => 'Invalid email or password'], 401);
        }

        // Create session - set user_id and capture session token
        $userId = (int) $userRow['id'];
        $_SESSION['user_id'] = $userId;
        $sessionToken = session_id();

        // CRITICAL: Force session to be written to database before responding
        session_write_close();

        // Log successful login
        logLogin($conn, $userId, $userRow['name']);

        respond([
            'message' => 'Logged in successfully',
            'user_id' => $userId,
            'session_token' => $sessionToken,
            'user' => [
                'id' => $userId,
                'email' => $userRow['email'],
                'name' => $userRow['name'],
            ],
        ]);
    }

    if ($action === 'logout') {
        $user = getCurrentUser($conn);
        if ($user) {
            logLogout($conn, (int) $user['id'], $user['name']);
        }
        // session_destroy() will use our custom handler to delete from the database
        session_destroy();

        respond(['message' => 'Logged out successfully']);
    }

    if ($action === 'me') {
        $user = getCurrentUser($conn);
        if (!$user) {
            respond(['user' => null, 'authenticated' => false], 401);
        }

        respond([
            'user' => $user,
            'authenticated' => true,
        ]);
    }

    // ============= LAB REFERENCE SEQUENCE INCREMENT =============
    // Atomically increments the next_number for a given scope and returns the new value.
    // Usage: GET /api.php?action=increment_lab_ref&scope=compressive_report
    //        or POST /api.php with JSON body { "action": "increment_lab_ref", "scope": "compressive_report" }
    if ($action === 'increment_lab_ref') {
        $scope = trim((string) ($_GET['scope'] ?? ($body['scope'] ?? 'compressive_report')));
        // Validate scope to prevent SQL injection
        if (!preg_match('/^[a-zA-Z0-9_]+$/', $scope)) {
            respond(['error' => 'Invalid scope'], 400);
        }
        $conn->begin_transaction();
        $seedStmt = $conn->prepare("INSERT IGNORE INTO `lab_reference_sequences` (`scope`, `next_number`) VALUES (?, 0)");
        if (!$seedStmt) {
            $conn->rollback();
            respond(['error' => 'Seed preparation failed'], 500);
        }
        $seedStmt->bind_param('s', $scope);
        $seedStmt->execute();

        $updateStmt = $conn->prepare("UPDATE `lab_reference_sequences` SET `next_number` = `next_number` + 1, `updated_at` = CURRENT_TIMESTAMP WHERE `scope` = ?");
        if (!$updateStmt) {
            $conn->rollback();
            respond(['error' => 'Update preparation failed'], 500);
        }
        $updateStmt->bind_param('s', $scope);
        $updateStmt->execute();

        $selectStmt = $conn->prepare("SELECT `next_number` FROM `lab_reference_sequences` WHERE `scope` = ?");
        if (!$selectStmt) {
            $conn->rollback();
            respond(['error' => 'Select preparation failed'], 500);
        }
        $selectStmt->bind_param('s', $scope);
        $selectStmt->execute();
        $selectResult = $selectStmt->get_result();
        $selectRow = $selectResult->fetch_assoc();
        $conn->commit();

        if (!$selectRow) {
            respond(['error' => 'Sequence not found after update'], 500);
        }

        respond([
            'scope' => $scope,
            'next_number' => $selectRow['next_number'],
        ]);
    }

    // ============= IMAGE UPLOAD ENDPOINT =============
    if ($action === 'upload') {
        ini_set('log_errors', 1);
        ini_set('error_log', __DIR__ . '/uploads_error.log');

        // Require authentication
        $user = requireAuth($conn);
        if (!$user) {
            respond(['error' => 'Unauthorized', 'debug' => 'Session validation failed'], 401);
        }
        $userId = (int) $_SESSION['user_id'];

        // Validate image_type
        $image_type = trim((string) ($_POST['image_type'] ?? $_GET['image_type'] ?? ''));
        $allowed_types = ['logo', 'contacts', 'stamp', 'pile_before', 'pile_after', 'avatar'];

        if (!$image_type || !in_array($image_type, $allowed_types, true)) {
            respond(['error' => 'Invalid image type. Must be: logo, contacts, stamp, pile_before, pile_after, or avatar'], 400);
        }

        // Check if file was uploaded
        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            respond(['error' => 'No file uploaded or upload error'], 400);
        }

        $file = $_FILES['file'];

        // Validate file size (max 50MB)
        $maxSize = 50 * 1024 * 1024;
        if ($file['size'] > $maxSize) {
            respond(['error' => 'File too large. Maximum size is 50MB'], 413);
        }

        // Validate MIME type
        $allowed_mimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        if (!in_array($file['type'], $allowed_mimes, true)) {
            respond(['error' => 'Invalid file type. Allowed: JPG, PNG, GIF, WebP'], 400);
        }

        // Create upload directory
        $upload_dir = __DIR__ . '/uploads/';
        if (!is_dir($upload_dir)) {
            if (!@mkdir($upload_dir, 0755, true)) {
                error_log('Upload directory creation failed');
                respond(['error' => 'Failed to create upload directory'], 500);
            }
        }

        // Generate unique filename
        $ext = strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
        $filename = $image_type . '_' . date('Ymd_His') . '_' . bin2hex(random_bytes(6)) . '.' . $ext;
        $file_path = $upload_dir . $filename;
        $relative_path = '/uploads/' . $filename;

        // Move uploaded file
        if (!@move_uploaded_file($file['tmp_name'], $file_path)) {
            error_log('Uploaded file move failed');
            respond(['error' => 'Failed to save uploaded file'], 500);
        }

        // Insert into database
        try {
            $stmt = $conn->prepare(
                "INSERT INTO admin_images (image_type, file_path, original_filename, file_size, mime_type, uploaded_by)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                    id = LAST_INSERT_ID(id),
                    file_path = VALUES(file_path),
                    original_filename = VALUES(original_filename),
                    file_size = VALUES(file_size),
                    mime_type = VALUES(mime_type),
                    uploaded_by = VALUES(uploaded_by),
                    uploaded_at = CURRENT_TIMESTAMP"
            );

            if (!$stmt) {
                throw new Exception("Prepare failed: " . $conn->error);
            }

            $stmt->bind_param(
                'sssisi',
                $image_type,
                $relative_path,
                $file['name'],
                $file['size'],
                $file['type'],
                $userId
            );

            if (!$stmt->execute()) {
                throw new Exception("Execute failed: " . $stmt->error);
            }

            $image_id = $conn->insert_id;

            // Log image upload
            logImageOperation($conn, "Uploaded {$image_type} image: {$file['name']} ({$file['size']} bytes)", $image_type, $image_id, $file['name'], $userId, $user['name'] ?? '');

            respond([
                'success' => true,
                'message' => 'Image uploaded successfully',
                'file_path' => $relative_path,
                'image_id' => $image_id,
                'image_type' => $image_type,
            ], 200);

        } catch (Exception $e) {
            error_log('Image database insert failed (' . get_class($e) . ')');
            // Clean up uploaded file if database insert fails
            if (file_exists($file_path)) {
                if (!@unlink($file_path)) {
                    error_log('Uploaded file cleanup failed');
                }
            }
            respond(['error' => 'Failed to save image to database', 'details' => $e->getMessage()], 500);
        }
    }

    // ============= RECEPTION PHOTO UPLOAD ENDPOINT =============
    if ($action === 'upload-reception-photo') {
        ini_set('log_errors', 1);
        ini_set('error_log', __DIR__ . '/uploads_error.log');

        // Require authentication
        $user = requireAuth($conn);
        if (!$user) {
            respond(['error' => 'Unauthorized', 'debug' => 'Session validation failed'], 401);
        }
        $userId = (int) $_SESSION['user_id'];

        // Validate rc_no
        $rcNo = trim((string) ($_POST['rc_no'] ?? $_GET['rc_no'] ?? ''));
        if (!$rcNo || !preg_match('/^[A-Za-z0-9_-]+$/', $rcNo)) {
            respond(['error' => 'Missing or invalid rc_no'], 400);
        }

        // Check if file was uploaded
        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            respond(['error' => 'No file uploaded or upload error'], 400);
        }

        $file = $_FILES['file'];

        // Validate file size (max 10MB)
        $maxSize = 10 * 1024 * 1024;
        if ($file['size'] > $maxSize) {
            respond(['error' => 'File too large. Maximum size is 10MB'], 413);
        }

        // Validate MIME type
        $allowed_mimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        if (!in_array($file['type'], $allowed_mimes, true)) {
            respond(['error' => 'Invalid file type. Allowed: JPG, PNG, GIF, WebP'], 400);
        }

        $ext = strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
        if (!in_array($ext, ['jpg', 'jpeg', 'png', 'gif', 'webp'], true)) {
            respond(['error' => 'Invalid file extension'], 400);
        }

        // Create upload directory: uploads/reception/
        $upload_dir = __DIR__ . '/uploads/reception/';
        if (!is_dir($upload_dir)) {
            if (!@mkdir($upload_dir, 0755, true)) {
                error_log('Reception upload directory creation failed');
                respond(['error' => 'Failed to create upload directory'], 500);
            }
        }

        // Generate unique filename prefixed with rc_no
        $filename = $rcNo . '_' . date('Ymd_His') . '_' . bin2hex(random_bytes(6)) . '.' . $ext;
        $file_path = $upload_dir . $filename;
        $relative_path = '/uploads/reception/' . $filename;

        // Move uploaded file
        if (!@move_uploaded_file($file['tmp_name'], $file_path)) {
            error_log('Reception photo move failed');
            respond(['error' => 'Failed to save uploaded file'], 500);
        }

        // Insert into database
        try {
            $stmt = $conn->prepare(
                "INSERT INTO reception_photos (rc_no, file_path, original_filename, file_size, mime_type, uploaded_by)
                 VALUES (?, ?, ?, ?, ?, ?)"
            );
            if (!$stmt) {
                throw new Exception("Prepare failed: " . $conn->error);
            }

            $stmt->bind_param(
                'sssisi',
                $rcNo,
                $relative_path,
                $file['name'],
                $file['size'],
                $file['type'],
                $userId
            );

            if (!$stmt->execute()) {
                throw new Exception("Execute failed: " . $stmt->error);
            }

            $photo_id = $conn->insert_id;

            respond([
                'success' => true,
                'message' => 'Photo uploaded successfully',
                'id' => $photo_id,
                'file_path' => $relative_path,
                'mime_type' => $file['type'],
                'rc_no' => $rcNo,
            ], 200);

        } catch (Exception $e) {
            error_log('Reception photo database insert failed (' . get_class($e) . ')');
            if (file_exists($file_path)) {
                if (!@unlink($file_path)) {
                    error_log('Reception photo cleanup failed');
                }
            }
            respond(['error' => 'Failed to save photo to database', 'details' => $e->getMessage()], 500);
        }
    }

    // ============= RECEPTION PHOTO DELETE ENDPOINT =============
    if ($action === 'delete-reception-photo') {
        $user = requireAuth($conn);
        if (!$user) {
            respond(['error' => 'Unauthorized', 'debug' => 'Session validation failed'], 401);
        }

        $body = $body ?: [];
        $id = $_GET['id'] ?? $body['id'] ?? null;
        if ($id === null || $id === '') {
            respond(['error' => 'Missing id'], 400);
        }

        $stmt = $conn->prepare("SELECT id, file_path, uploaded_by FROM reception_photos WHERE id = ? LIMIT 1");
        if (!$stmt) {
            respond(['error' => 'Database error'], 500);
        }
        $stmt->bind_param('i', $id);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();

        if (!$row) {
            respond(['error' => 'Photo not found'], 404);
        }

        if ((int) $row['uploaded_by'] !== (int) $user['id']) {
            respond(['error' => 'You can only delete photos you uploaded'], 403);
        }

        // Unlink the physical file (path-validated inside uploads/)
        $filePath = __DIR__ . $row['file_path'];
        $realPath = realpath($filePath);
        $uploadsDir = realpath(__DIR__ . '/uploads/');
        if ($realPath && $uploadsDir && strpos($realPath, $uploadsDir) === 0 && file_exists($realPath)) {
            @unlink($realPath);
        }

        // Delete the row
        $stmt = $conn->prepare("DELETE FROM reception_photos WHERE id = ?");
        if (!$stmt) {
            respond(['error' => 'Database error'], 500);
        }
        $stmt->bind_param('i', $id);
        $stmt->execute();
        $stmt->close();

        respond(['success' => true, 'message' => 'Photo deleted', 'id' => $id], 200);
    }

    // ============= CORING PHOTO UPLOAD ENDPOINT =============
    if ($action === 'upload-coring-photo') {
        $user = requireAuth($conn);
        if (!$user) {
            respond(['error' => 'Unauthorized', 'debug' => 'Session validation failed'], 401);
        }
        $userId = (int) $_SESSION['user_id'];

        $imageType = trim((string) ($_POST['image_type'] ?? $_GET['image_type'] ?? ''));
        if (!in_array($imageType, ['before', 'after'], true)) {
            respond(['error' => 'Invalid image_type. Must be before or after'], 400);
        }

        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            respond(['error' => 'No file uploaded or upload error'], 400);
        }

        $file = $_FILES['file'];

        $maxSize = 10 * 1024 * 1024;
        if ($file['size'] > $maxSize) {
            respond(['error' => 'File too large. Maximum size is 10MB'], 413);
        }

        $allowed_mimes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        if (!in_array($file['type'], $allowed_mimes, true)) {
            respond(['error' => 'Invalid file type. Allowed: JPG, PNG, GIF, WebP'], 400);
        }

        $ext = strtolower(pathinfo($file['name'], PATHINFO_EXTENSION));
        $allowed_exts = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
        if (!in_array($ext, $allowed_exts, true)) {
            respond(['error' => 'Invalid file extension'], 400);
        }

    // Coring photos live in /uploads/coring/ so preview and upload paths match.
    $upload_dir = __DIR__ . '/uploads/coring/';
    if (!is_dir($upload_dir)) {
        if (!@mkdir($upload_dir, 0755, true)) {
            error_log('Coring upload directory creation failed');
            respond(['error' => 'Failed to create upload directory'], 500);
        }
    }

    $filename = 'coring_' . $imageType . '_' . date('Ymd_His') . '_' . bin2hex(random_bytes(6)) . '.' . $ext;
    $file_path = $upload_dir . $filename;
    $relative_path = '/uploads/coring/' . $filename;

    error_log('Coring photo upload started: type=' . $imageType . ', file=' . $file['name'] . ', size=' . $file['size'] . ', user=' . $userId);

    if (!@move_uploaded_file($file['tmp_name'], $file_path)) {
        error_log('Coring photo move failed: file=' . $file['name'] . ', user=' . $userId);
        respond(['error' => 'Failed to save uploaded file'], 500);
    }

    error_log('Coring photo saved to disk: path=' . $relative_path . ', user=' . $userId);

        try {
            $stmt = $conn->prepare(
                "INSERT INTO coring_photos (image_type, file_path, original_filename, file_size, mime_type, uploaded_by)
                 VALUES (?, ?, ?, ?, ?, ?)"
            );
            if (!$stmt) {
                throw new Exception("Prepare failed: " . $conn->error);
            }

            $stmt->bind_param(
                'sssisi',
                $imageType,
                $relative_path,
                $file['name'],
                $file['size'],
                $file['type'],
                $userId
            );

            if (!$stmt->execute()) {
                throw new Exception("Execute failed: " . $stmt->error);
            }

            $photo_id = $conn->insert_id;

            error_log('Coring photo DB insert complete: id=' . $photo_id . ', path=' . $relative_path . ', user=' . $userId);

            respond([
                'success' => true,
                'message' => 'Photo uploaded successfully',
                'id' => $photo_id,
                'file_path' => $relative_path,
                'image_type' => $imageType,
            ], 200);

        } catch (Exception $e) {
            error_log('Coring photo database insert failed (' . get_class($e) . '): ' . $e->getMessage() . ', user=' . $userId);
            if (file_exists($file_path)) {
                if (!@unlink($file_path)) {
                    error_log('Coring photo cleanup failed: path=' . $file_path . ', user=' . $userId);
                }
            }
            respond(['error' => 'Failed to save photo to database', 'details' => $e->getMessage()], 500);
        }
    }

    if ($action === 'delete-coring-photo') {
        $user = requireAuth($conn);
        $userId = (int) $user['id'];

        $body = $body ?: [];
        $filePath = $body['file_path'] ?? '';
        if (!is_string($filePath) || !preg_match('#^/uploads/(coring/|coring_before_|coring_after_|pile_before_|pile_after_)[A-Za-z0-9_.\-]+$#', $filePath)) {
            respond(['error' => 'Invalid file_path'], 400);
        }

        // Check coring_photos first (new uploads via upload-coring-photo).
        // A row may already be linked to a test result (link-coring-photos runs on save),
        // so do not filter on test_result_id here: the file_path is unique per upload and
        // the owner check is what protects other users' photos.
        $stmt = $conn->prepare(
            "SELECT id, file_path FROM coring_photos
             WHERE file_path = ? AND uploaded_by = ? LIMIT 1"
        );
        if (!$stmt) {
            respond(['error' => 'Database error'], 500);
        }
        $stmt->bind_param('si', $filePath, $userId);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();

        $sourceTable = 'coring_photos';

        // Fallback: check admin_images for legacy uploads via the general upload action
        if (!$row) {
            $stmt = $conn->prepare(
                "SELECT id, file_path FROM admin_images
                 WHERE file_path = ? AND uploaded_by = ? AND image_type IN ('pile_before', 'pile_after') LIMIT 1"
            );
            if (!$stmt) {
                respond(['error' => 'Database error'], 500);
            }
            $stmt->bind_param('si', $filePath, $userId);
            $stmt->execute();
            $row = $stmt->get_result()->fetch_assoc();
            $stmt->close();
            $sourceTable = 'admin_images';
        }

        $uploadsRoot = realpath(__DIR__ . '/uploads/');

        if (!$row) {
            // Some coring images predate the upload-coring-photo/admin_images rows: the
            // path is only referenced from the test result payload while the file itself
            // still lives under /uploads/. Remove the orphan so "delete" behaves the same
            // for every image instead of failing with a misleading 404. If the physical
            // file is already gone, that's fine — the frontend reference is what matters.
            $orphanPath = realpath(__DIR__ . $filePath);
            if ($orphanPath && $uploadsRoot && strpos($orphanPath, $uploadsRoot) === 0 && is_file($orphanPath)) {
                @unlink($orphanPath);
            }
            respond(['success' => true, 'message' => 'Photo deleted']);
        }

        // Unlink inside the uploads tree; /uploads/coring/ is nested below /uploads/,
        // so the single root check covers both new and legacy paths.
        $realPath = realpath(__DIR__ . $row['file_path']);
        if ($realPath && $uploadsRoot && strpos($realPath, $uploadsRoot) === 0 && is_file($realPath)) {
            @unlink($realPath);
        }

        $stmt = $conn->prepare("DELETE FROM {$sourceTable} WHERE id = ?");
        if (!$stmt) {
            respond(['error' => 'Database error'], 500);
        }
        $photoId = (int) $row['id'];
        $stmt->bind_param('i', $photoId);
        $stmt->execute();
        $stmt->close();

        respond(['success' => true, 'message' => 'Photo deleted']);
    }

    if ($action === 'link-coring-photos') {
        $user = requireAuth($conn);
        if (!$user) {
            respond(['error' => 'Unauthorized'], 401);
        }
        $userId = (int) $_SESSION['user_id'];

        $projectId = (int) ($body['project_id'] ?? 0);
        $testResultId = (int) ($body['test_result_id'] ?? 0);
        $filePaths = is_array($body['file_paths'] ?? null) ? $body['file_paths'] : [];
        $filePaths = array_values(array_filter($filePaths, static fn($p) => is_string($p) && preg_match('#^/uploads/(coring/|coring_before_|coring_after_|pile_before_|pile_after_)[A-Za-z0-9_.\-]+$#', $p)));

        if ($projectId <= 0 || $testResultId <= 0) {
            respond(['error' => 'project_id and test_result_id are required'], 400);
        }
        if (count($filePaths) === 0) {
            respond(['success' => true, 'linked' => 0], 200);
        }

        $placeholders = implode(',', array_fill(0, count($filePaths), '?'));
        $stmt = $conn->prepare(
            "UPDATE coring_photos SET project_id = ?, test_result_id = ?
             WHERE uploaded_by = ? AND file_path IN ($placeholders)"
        );
        if (!$stmt) {
            respond(['error' => 'Failed to prepare photo link'], 500);
        }
        $types = 'iii' . str_repeat('s', count($filePaths));
        $params = array_merge([$projectId, $testResultId, $userId], $filePaths);
        $stmt->bind_param($types, ...$params);
        if (!$stmt->execute()) {
            error_log('Coring photo link failed: ' . $stmt->error);
            respond(['error' => 'Failed to link photos'], 500);
        }

        respond(['success' => true, 'linked' => $stmt->affected_rows], 200);
    }

    // ============= IMAGE SERVE ENDPOINT (fixes CORS for exports) =============
    if ($action === 'serve-image') {
        // Allow serving images to authenticated users
        $user = getCurrentUser($conn);

        // Get image identifier (either by image_id or image_type for latest, or file_path for coring images)
        $imageId = $_GET['image_id'] ?? $body['image_id'] ?? null;
        $imageType = $_GET['image_type'] ?? $body['image_type'] ?? null;
        $filePath = $_GET['file_path'] ?? $body['file_path'] ?? null;
        // `?v=<row version>` marks a URL as content-addressed from the caller's point
        // of view. Unversioned by-type URLs must never be cached: they always mean
        // "the current logo/stamp", which changes on every upload.
        $hasVersion = isset($_GET['v']) || isset($body['v']);

        $sql = null;
        $params = [];
        $paramTypes = '';

        if ($imageId) {
            $sql = "SELECT id, file_path, mime_type FROM admin_images WHERE id = ? LIMIT 1";
            $params = [$imageId];
            $paramTypes = 'i';
        } elseif ($imageType && in_array($imageType, ['logo', 'contacts', 'stamp', 'pile_before', 'pile_after'], true)) {
            // Get the latest image of this type
            $sql = "SELECT id, file_path, mime_type FROM admin_images WHERE image_type = ? ORDER BY id DESC LIMIT 1";
            $params = [$imageType];
            $paramTypes = 's';
        } elseif ($filePath) {
            // Serve coring or other uploaded images by file path
            // Validate the path is within uploads directory
            $realPath = realpath(__DIR__ . $filePath);
            $uploadsDir = realpath(__DIR__ . '/uploads/');

            if (!$realPath || !$uploadsDir || strpos($realPath, $uploadsDir) !== 0) {
                error_log('Image path validation failed for file_path: ' . $filePath);
                respond(['error' => 'Invalid image path'], 400);
            }

            if (!file_exists($realPath)) {
                respond(['error' => 'Image file not found'], 404);
            }

            // Read and serve the image file with proper headers
            // CORS headers are already set by CORS configuration at the top of api.php
            $mimeType = mime_content_type($realPath) ?: 'image/png';
            $fileSize = filesize($realPath);

            // Clear any previous output
            if (ob_get_length()) {
                ob_clean();
            }

            // Set response headers for image serving
            http_response_code(200);
            header('Content-Type: ' . $mimeType);
            header('Content-Length: ' . $fileSize);
            header('Content-Disposition: inline; filename=' . basename($realPath));
            // A file_path names a specific upload (random suffix in the filename),
            // so its bytes never change and it is safe to cache aggressively.
            header('Cache-Control: public, max-age=31536000, immutable'); // Immutable upload file

            // Stream the file
            if (readfile($realPath) === false) {
                error_log('Image file read failed for file_path: ' . $filePath);
                http_response_code(500);
                echo 'Failed to read image';
                exit;
            }

            exit;
        } else {
            respond(['error' => 'Invalid image_id, image_type, or file_path'], 400);
        }

        $stmt = $conn->prepare($sql);
        if (!$stmt) {
            error_log('Image query preparation failed');
            respond(['error' => 'Database error'], 500);
        }

        if ($params) {
            $stmt->bind_param($paramTypes, ...$params);
        }

        $stmt->execute();
        $result = $stmt->get_result();
        $row = $result->fetch_assoc();
        $stmt->close();

        if (!$row || !$row['file_path']) {
            respond(['error' => 'Image not found'], 404);
        }

        $filePath = __DIR__ . $row['file_path'];

        // Validate file exists and is within uploads directory
        $realPath = realpath($filePath);
        $uploadsDir = realpath(__DIR__ . '/uploads/');

        if (!$realPath || !$uploadsDir || strpos($realPath, $uploadsDir) !== 0) {
            error_log('Image path validation failed');
            respond(['error' => 'Invalid image path'], 400);
        }

        if (!file_exists($realPath)) {
            respond(['error' => 'Image file not found'], 404);
        }

        // Read and serve the image file with proper headers
        // Headers are already set by CORS configuration at the top of api.php
        // This response is NOT JSON, it's the raw image file
        $mimeType = $row['mime_type'] ?? 'image/png';
        $fileSize = filesize($realPath);

        // Clear any previous output
        if (ob_get_length()) {
            ob_clean();
        }

        // Set response headers for image serving
        http_response_code(200);
        header('Content-Type: ' . $mimeType);
        header('Content-Length: ' . $fileSize);
        header('Content-Disposition: inline; filename=' . basename($realPath));
        // Versioned URLs pin one artwork revision; bare image_type/image_id URLs
        // resolve to "whatever is current" and must not survive in a browser cache.
        header(
            $hasVersion
                ? 'Cache-Control: public, max-age=31536000, immutable'
                : 'Cache-Control: private, no-store, max-age=0, must-revalidate'
        );

        // CORS headers are already set at the top of this file,
        // so fetch() with custom headers will work now

        // Stream the file
        if (readfile($realPath) === false) {
            error_log('Image file read failed');
            http_response_code(500);
            echo 'Failed to read image';
            exit;
        }

        exit;
    }

    // ============= DOCUMENT TABLES (quotations, invoices, price list) =============
    // App documents keyed by a client-generated string id with an opaque
    // `payload_json` body. Table name, not just auth, must match this whitelist.

    $docTables = [
        'quotations' => true,
        'invoices' => true,
        'quotation_price_list' => true,
    ];

    $docTableName = static function (array $body) use ($docTables): string {
        $table = strtolower(trim((string) ($body['table'] ?? $_GET['table'] ?? '')));
        if ($table === '' || !isset($docTables[$table])) {
            respond(['error' => 'Invalid or unsupported table'], 400);
        }
        return $table;
    };

    if ($action === 'doclist' || $action === 'docsave' || $action === 'docdelete') {
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];
        $table = $docTableName($body);

        // Same whitelist permission model as CRUD tables; admin (id=1) bypasses.
        // A quotations permission covers all quotation documents.
        $permTable = 'quotations';
        if (!hasTablePermission($conn, $userId, $permTable) && !hasTablePermission($conn, $userId, $table)) {
            respond(['error' => 'Access denied: No permission to access this table'], 403);
        }

        if ($action === 'doclist') {
            $stmt = $conn->prepare(sprintf(
                'SELECT `id`, `payload_json`, `created_at`, `updated_at` FROM `%s` ORDER BY `created_at` DESC LIMIT 5000',
                $table
            ));
            if (!$stmt) {
                respond(['error' => 'Database error: ' . $conn->error], 500);
            }
            $stmt->execute();
            $result = $stmt->get_result();
            $rows = [];
            while ($row = $result->fetch_assoc()) {
                $rows[] = hydrateRow($row);
            }
            $stmt->close();
            respond(['table' => $table, 'data' => $rows]);
        }

        if ($action === 'docsave') {
            $id = trim((string) ($body['id'] ?? ''));
            if ($id === '') {
                respond(['error' => 'Missing id'], 400);
            }
            $payload = $body['payload'] ?? $body['data'] ?? null;
            if (!is_array($payload)) {
                respond(['error' => 'Missing payload object'], 422);
            }
            $payload['id'] = $id;
            $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

            $check = $conn->prepare(sprintf('SELECT `id` FROM `%s` WHERE `id` = ? LIMIT 1', $table));
            $check->bind_param('s', $id);
            $check->execute();
            $exists = $check->get_result()->fetch_assoc();
            $check->close();

            if ($exists) {
                $stmt = $conn->prepare(sprintf(
                    'UPDATE `%s` SET `payload_json` = ?, `updated_at` = NOW() WHERE `id` = ?',
                    $table
                ));
                $stmt->bind_param('ss', $json, $id);
            } else {
                $stmt = $conn->prepare(sprintf(
                    'INSERT INTO `%s` (`id`, `payload_json`, `created_at`, `updated_at`) VALUES (?, ?, NOW(), NOW())',
                    $table
                ));
                $stmt->bind_param('ss', $id, $json);
            }
            if (!$stmt->execute()) {
                respond(['error' => 'Database error: ' . $stmt->error], 500);
            }
            $stmt->close();

            respond(['message' => 'Saved', 'table' => $table, 'id' => $id, 'data' => $payload]);
        }

        if ($action === 'docdelete') {
            $id = trim((string) ($body['id'] ?? $_GET['id'] ?? ''));
            if ($id === '') {
                respond(['error' => 'Missing id'], 400);
            }
            $stmt = $conn->prepare(sprintf('DELETE FROM `%s` WHERE `id` = ?', $table));
            $stmt->bind_param('s', $id);
            $stmt->execute();
            $deleted = $stmt->affected_rows > 0;
            $stmt->close();

            respond(['message' => 'Deleted', 'table' => $table, 'id' => $id, 'deleted' => $deleted]);
        }
    }

    // ============= PER-USER DRAFTS (unsaved test-form scratch) =============
    // `user_drafts` table (migrate_user_drafts_remote.sql). Any signed-in user
    // reads/writes only their own drafts. Keys are arbitrary strings (the app
    // uses `lab_draft:*`); payloads are opaque JSON. Conflict policy on the
    // client is last-write-wins; `updated_at` tracks server receipt time.

    if ($action === 'draftget' || $action === 'draftsave' || $action === 'draftdelete') {
        requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];

        $key = trim((string) ($body['key'] ?? $body['id'] ?? $_GET['key'] ?? ''));
        if ($key === '' || strlen($key) > 191) {
            respond(['error' => 'Missing or too-long key'], 400);
        }

        if ($action === 'draftget') {
            $stmt = $conn->prepare('SELECT `payload_json`, `created_at`, `updated_at` FROM `user_drafts` WHERE `user_id` = ? AND `draft_key` = ? LIMIT 1');
            $stmt->bind_param('is', $userId, $key);
            $stmt->execute();
            $row = $stmt->get_result()->fetch_assoc();
            $stmt->close();
            $payload = null;
            if ($row) {
                $decoded = json_decode((string) $row['payload_json'], true);
                $payload = json_last_error() === JSON_ERROR_NONE ? $decoded : null;
            }
            respond([
                'key' => $key,
                'payload' => $payload,
                'updated_at' => $row['updated_at'] ?? null,
            ]);
        }

        if ($action === 'draftsave') {
            $payload = $body['payload'] ?? $body['data'] ?? null;
            if (!is_array($payload) && !is_scalar($payload) && $payload !== null) {
                respond(['error' => 'Invalid payload'], 422);
            }
            $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

            // Check-then-insert/update (portable across MySQL versions).
            $check = $conn->prepare('SELECT `id` FROM `user_drafts` WHERE `user_id` = ? AND `draft_key` = ? LIMIT 1');
            $check->bind_param('is', $userId, $key);
            $check->execute();
            $exists = $check->get_result()->fetch_assoc();
            $check->close();

            if ($exists) {
                $stmt = $conn->prepare('UPDATE `user_drafts` SET `payload_json` = ?, `updated_at` = NOW() WHERE `user_id` = ? AND `draft_key` = ?');
                $stmt->bind_param('sis', $json, $userId, $key);
            } else {
                $stmt = $conn->prepare('INSERT INTO `user_drafts` (`user_id`, `draft_key`, `payload_json`, `created_at`, `updated_at`) VALUES (?, ?, ?, NOW(), NOW())');
                $stmt->bind_param('iss', $userId, $key, $json);
            }
            if (!$stmt->execute()) {
                respond(['error' => 'Database error: ' . $stmt->error], 500);
            }
            $stmt->close();
            respond(['message' => 'Draft saved', 'key' => $key]);
        }

        if ($action === 'draftdelete') {
            $stmt = $conn->prepare('DELETE FROM `user_drafts` WHERE `user_id` = ? AND `draft_key` = ?');
            $stmt->bind_param('is', $userId, $key);
            $stmt->execute();
            $deleted = $stmt->affected_rows > 0;
            $stmt->close();
            respond(['message' => 'Draft deleted', 'key' => $key, 'deleted' => $deleted]);
        }
    }

    // ============= CRUD ENDPOINTS (require authentication) =============

    $table = tableName($body);
    $schema = columnSchema($conn, $table);
    $primaryKey = $schema['primaryKey'] ?? 'id';

    if ($action === '') {
        $action = $method === 'GET'
            ? (isset($_GET['id']) || isset($body['id']) ? 'read' : 'list')
            : match ($method) {
                'POST' => 'create',
                'PUT', 'PATCH' => 'update',
                'DELETE' => 'delete',
                default => '',
            };
    }

    if ($action === '') {
        respond(['error' => 'Unsupported action'], 405);
    }

    if ($action === 'schema') {
        // Check if user has permission to access this table
        // Schema information could be considered sensitive metadata
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];

        if (!in_array($table, ['users', 'user_allowed_tables'], true) && !hasTablePermission($conn, $userId, $table)) {
            respond(['error' => 'Access denied: No permission to view schema for this table'], 403);
        }

        respond([
            'table' => $table,
            'primaryKey' => $primaryKey,
            'columns' => array_values(array_map(fn ($col) => [
                'name' => $col['Field'],
                'type' => $col['Type'],
                'nullable' => $col['Null'] === 'YES',
                'key' => $col['Key'],
                'default' => $col['Default'],
                'extra' => $col['Extra'],
            ], $schema['columns'])),
        ]);
    }

    if ($action === 'list') {
        // Allow public tables to be listed without authentication
        $publicTables = ['test_definitions'];
        // Tables that don't filter by user_id (can be listed by authenticated admins)
        $adminTables = ['users', 'user_allowed_tables'];

        $user = null;
        $userId = null;

        if (!in_array($table, $publicTables, true)) {
            // Require authentication for non-public tables
            $user = requireAuth($conn);
            $userId = (int) $_SESSION['user_id'];
        } else {
            // For public tables, get user if authenticated
            $user = getCurrentUser($conn);
            $userId = $user ? (int) $_SESSION['user_id'] : null;
        }

        // Check if user has permission to access this table (whitelist model)
        // Admin tables are always accessible by authenticated admins
        // For other tables, user must have explicit permission in user_allowed_tables
        if ($userId && !in_array($table, $adminTables, true)) {
            if (!hasTablePermission($conn, $userId, $table)) {
                respond(['error' => 'Access denied: No permission to access this table'], 403);
            }
        }

        $limit = isset($_GET['limit']) ? max(1, (int) $_GET['limit']) : 100;
        $offset = isset($_GET['offset']) ? max(0, (int) $_GET['offset']) : 0;
        $orderBy = (string) ($_GET['orderBy'] ?? $primaryKey);
        $direction = strtoupper((string) ($_GET['direction'] ?? 'DESC'));

        if (!isset($schema['columns'][$orderBy])) {
            $orderBy = $primaryKey;
        }
        if (!in_array($direction, ['ASC', 'DESC'], true)) {
            $direction = 'DESC';
        }

        // Filter by user_id if the table has it and user is authenticated
        // EXCEPT for admin tables (users, user_allowed_tables) which should show all records
        $whereClauses = [];
        if ($userId && isset($schema['columns']['user_id']) && !in_array($table, $adminTables, true)) {
            // For test_results with JOIN, qualify column with table alias
            if ($table === 'test_results') {
                $whereClauses[] = "tr.`user_id` = $userId";
            } else {
                $whereClauses[] = "`user_id` = $userId";
            }
        }

        // Honour the `filter` query param the API client sends as `column=value`
        // pairs (e.g. `project_id=11`). Unknown columns are dropped by the
        // parser, and every value is bound - the raw filter never reaches SQL.
        $listFilter = listFilterConditions($schema, $table === 'test_results' ? 'tr.' : '');
        $filterValues = $listFilter['values'];
        foreach ($listFilter['conditions'] as $condition) {
            $whereClauses[] = $condition;
        }

        // Soft-deleted rows are hidden by default for tables that support trash/restore.
        $hasDeletedAt = isset($schema['columns']['deleted_at']);
        $includeDeleted = ($_GET['includeDeleted'] ?? '') === '1';
        $deletedOnly = ($_GET['deletedOnly'] ?? '') === '1';
        if ($hasDeletedAt) {
            $deletedCol = $table === 'test_results' ? 'tr.`deleted_at`' : "`deleted_at`";
            if ($deletedOnly) {
                $whereClauses[] = "$deletedCol IS NOT NULL";
            } elseif (!$includeDeleted) {
                $whereClauses[] = "$deletedCol IS NULL";
            }
        }

        $whereClause = $whereClauses === [] ? '' : 'WHERE ' . implode(' AND ', $whereClauses);

        // Special handling for test_results: JOIN with projects to get project names
        if ($table === 'test_results') {
            $sql = "SELECT tr.*, p.name as project_name FROM `test_results` tr
                    LEFT JOIN `projects` p ON tr.project_id = p.id
                    $whereClause ORDER BY tr.`project_id` DESC, tr.`test_number` DESC, tr.`id` DESC LIMIT ? OFFSET ?";
        } else {
            $sql = "SELECT * FROM `$table` $whereClause ORDER BY `$orderBy` $direction LIMIT ? OFFSET ?";
        }
        $stmt = $conn->prepare($sql);
        if (!$stmt) {
            error_log("List query preparation failed for table=$table");
            respond(['error' => 'Database error: ' . $conn->error], 500);
        }
        $listTypes = str_repeat('s', count($filterValues)) . 'ii';
        bindParams($stmt, $listTypes, [...$filterValues, $limit, $offset]);
        $stmt->execute();
        $result = $stmt->get_result();

        $rows = [];
        while ($row = $result->fetch_assoc()) {
            $rows[] = hydrateRow($row);
        }

        respond([
            'table' => $table,
            'data' => $rows,
            'limit' => $limit,
            'offset' => $offset,
        ]);
    }

    if ($action === 'read') {
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];

        // Check if user has permission to access this table
        if (!in_array($table, ['users', 'user_allowed_tables'], true) && !hasTablePermission($conn, $userId, $table)) {
            respond(['error' => 'Access denied: No permission to access this table'], 403);
        }

        $id = $_GET['id'] ?? $body['id'] ?? null;
        if ($id === null || $id === '') {
            respond(['error' => 'Missing id'], 400);
        }

        // Check ownership if table has user_id
        $whereClause = "`$primaryKey` = ?";
        if (isset($schema['columns']['user_id'])) {
            $whereClause .= " AND `user_id` = $userId";
        }
        $hasDeletedAt = isset($schema['columns']['deleted_at']);
        $includeDeleted = ($_GET['includeDeleted'] ?? ($_GET['include_deleted'] ?? '')) === '1';
        if ($hasDeletedAt && !$includeDeleted) {
            $whereClause .= " AND `deleted_at` IS NULL";
        }

        $sql = "SELECT * FROM `$table` WHERE $whereClause LIMIT 1";
        $stmt = $conn->prepare($sql);
        $stmt->bind_param('s', $id);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();

        if (!$row) {
            respond([
                'error' => 'Record not found',
                'table' => $table,
                'id' => $id,
                'hint' => 'The record may have been deleted, or it may belong to a different user.',
            ], 404, sprintf('table=%s id=%s', $table, is_scalar($id) ? (string) $id : '?'));
        }

        respond(['table' => $table, 'data' => hydrateRow($row)]);
    }

    if ($action === 'create') {
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];

        // Check if user has permission to access this table
        if ($table === 'user_allowed_tables') {
            if ($userId !== 1 && !hasTablePermission($conn, $userId, 'users')) {
                respond(['error' => 'Access denied: No permission to manage user permissions'], 403);
            }
        } elseif ($table !== 'users' && !hasTablePermission($conn, $userId, $table)) {
            respond(['error' => 'Access denied: No permission to create records in this table'], 403);
        }

        $payload = filteredPayload($body);

        // Automatically add user_id if table has it.
        // Exception: user_allowed_tables is an admin-managed mapping where the
        // target user_id is intentionally provided by the caller.
        if (isset($schema['columns']['user_id']) && $table !== 'user_allowed_tables') {
            $payload['user_id'] = $userId;
        }

        // Per-project test numbering: auto-assign test_number on create when omitted
        if ($table === 'test_results' && !isset($payload['test_number']) && isset($payload['project_id'])) {
            $numStmt = $conn->prepare('SELECT COALESCE(MAX(`test_number`), 0) + 1 AS next_num FROM `test_results` WHERE `project_id` = ?');
            if ($numStmt) {
                $pid = (int) $payload['project_id'];
                $numStmt->bind_param('i', $pid);
                $numStmt->execute();
                $numRes = $numStmt->get_result();
                if ($numRes && ($row = $numRes->fetch_assoc())) {
                    $payload['test_number'] = (int) $row['next_num'];
                }
                $numStmt->close();
            }
        }


        $columns = [];
        $placeholders = [];
        $values = [];

        foreach ($payload as $column => $value) {
            if (!isset($schema['columns'][$column]) || in_array($column, $schema['autoIncrement'], true)) {
                continue;
            }

            $columns[] = "`$column`";
            $placeholders[] = '?';
            $values[] = normalizeValue($value);
        }

        if ($columns === []) {
            respond(['error' => 'No valid fields provided for insert'], 422);
        }

        $sql = sprintf(
            'INSERT INTO `%s` (%s) VALUES (%s)',
            $table,
            implode(', ', $columns),
            implode(', ', $placeholders)
        );

        $stmt = $conn->prepare($sql);
        if (!$stmt) {
            error_log("Create query preparation failed for table=$table");
            respond(['error' => 'Database error: ' . $conn->error], 500);
        }

        bindParams($stmt, str_repeat('s', count($values)), $values);

        if (!$stmt->execute()) {
            error_log("Create query failed for table=$table");
            respond(['error' => 'Database error: ' . $stmt->error], 500);
        }

        // Verify that the INSERT actually affected a row
        if ($stmt->affected_rows <= 0) {
            respond(['error' => 'Failed to insert record - database did not accept the insert'], 500);
        }

        $insertId = $conn->insert_id;
        $created = $conn->query("SELECT * FROM `$table` WHERE `$primaryKey` = '" . $conn->real_escape_string((string) $insertId) . "' LIMIT 1")->fetch_assoc();

        // Log audit for Atterberg test saves (non-blocking)
        if ($table === 'test_results' && ($payload['test_key'] ?? '') === 'atterberg') {
            $dataPoints = (int) ($payload['data_points'] ?? 0);
            logAuditSave($conn, $insertId, $userId, 'completed', $dataPoints, 'atterberg');
        }

        // Log CRUD operation
        logCrudOperation($conn, "Created new record in {$table} (ID: {$insertId})" . (isset($payload['test_key']) ? " [{$payload['test_key']}]" : ''), $table, $insertId, $userId, $user['name'] ?? '', [
            'table' => $table,
            'fields' => redactAuditRecord($created ?? $payload),
        ]);

        respond([
            'message' => 'Record created',
            'table' => $table,
            'id' => $insertId,
            'data' => $created ? hydrateRow($created) : null,
            'last_saved_at' => date('Y-m-d H:i:s'),
        ], 201);
    }

    if ($action === 'update') {
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];

        // Check if user has permission to access this table
        if (!in_array($table, ['users', 'user_allowed_tables'], true) && !hasTablePermission($conn, $userId, $table)) {
            respond(['error' => 'Access denied: No permission to update records in this table'], 403);
        }

        $id = $_GET['id'] ?? $body['id'] ?? null;
        if ($id === null || $id === '') {
            respond(['error' => 'Missing id'], 400);
        }
        // Check ownership if table has user_id
        if (isset($schema['columns']['user_id'])) {
            $checkStmt = $conn->prepare("SELECT id FROM `$table` WHERE `$primaryKey` = ? AND `user_id` = ? LIMIT 1");
            $checkStmt->bind_param('si', $id, $userId);
            $checkStmt->execute();
            if (!$checkStmt->get_result()->fetch_assoc()) {
                respond(['error' => 'Record not found or forbidden'], 404, sprintf('table=%s id=%s', $table, is_scalar($id) ? (string) $id : '?'));
            }
            $checkStmt->close();
        }

        $payload = filteredPayload($body);

        // Prevent user_id from being updated
        unset($payload['user_id']);

        $beforeResult = $conn->query("SELECT * FROM `$table` WHERE `$primaryKey` = '" . $conn->real_escape_string((string) $id) . "' LIMIT 1");
        $beforeRow = $beforeResult ? $beforeResult->fetch_assoc() : null;

        $sets = [];
        $values = [];
        $auditFields = [];

        foreach ($payload as $column => $value) {
            if (!isset($schema['columns'][$column]) || $column === $primaryKey || in_array($column, $schema['autoIncrement'], true)) {
                continue;
            }

            $sets[] = "`$column` = ?";
            $values[] = normalizeValue($value);

            $before = $beforeRow[$column] ?? null;
            $changed = (!is_scalar($value) && $value !== null) || (string) $before !== (string) $value;
            if ($changed) {
                $auditFields[$column] = in_array(strtolower($column), AUDIT_REDACTED_COLUMNS, true)
                    ? '[redacted]'
                    : ['from' => $before, 'to' => $value];
            }
        }

        if ($sets === []) {
            respond(['error' => 'No valid fields provided for update'], 422);
        }

        $sql = sprintf(
            'UPDATE `%s` SET %s WHERE `%s` = ?',
            $table,
            implode(', ', $sets),
            $primaryKey
        );

        $values[] = $id;
        $stmt = $conn->prepare($sql);
        if (!$stmt) {
            error_log("Update query preparation failed for table=$table");
            respond(['error' => 'Database error: ' . $conn->error], 500);
        }

        bindParams($stmt, str_repeat('s', count($values)), $values);

        if (!$stmt->execute()) {
            error_log("Update query failed for table=$table");
            respond(['error' => 'Database error: ' . $stmt->error], 500);
        }

        // Verify that the record exists (affected_rows can be 0 if no values changed)
        if ($stmt->affected_rows < 0) {
            respond(['error' => 'Failed to update record - database error'], 500);
        }

        // In MySQL, affected_rows = 0 means either:
        // 1. The record doesn't exist, OR
        // 2. The new values are identical to existing values
        // We should verify the record exists if affected_rows = 0
        if ($stmt->affected_rows === 0) {
            $verifyStmt = $conn->prepare("SELECT 1 FROM `$table` WHERE `$primaryKey` = ? LIMIT 1");
            if (!$verifyStmt) {
                error_log("Update verification query preparation failed for table=$table");
                respond(['error' => 'Database error: ' . $conn->error], 500);
            }
            $verifyStmt->bind_param('s', $id);
            $verifyStmt->execute();
            $verifyResult = $verifyStmt->get_result()->fetch_assoc();
            $verifyStmt->close();

            if (!$verifyResult) {
                respond(['error' => 'Failed to update record - no rows matched the update criteria'], 500);
            }
        }

        $updated = $conn->query("SELECT * FROM `$table` WHERE `$primaryKey` = '" . $conn->real_escape_string((string) $id) . "' LIMIT 1")->fetch_assoc();

        // Log audit for Atterberg test saves (non-blocking)
        if ($table === 'test_results' && ($payload['test_key'] ?? '') === 'atterberg') {
            $dataPoints = (int) ($payload['data_points'] ?? 0);
            logAuditSave($conn, (int) $id, $userId, 'completed', $dataPoints, 'atterberg');
        }

        // Log CRUD operation
        logCrudOperation($conn, "Updated {$table} record ID {$id}" . ($auditFields !== [] ? " (changed: " . implode(', ', array_keys($auditFields)) . ")" : ''), $table, (int) $id, $userId, $user['name'] ?? '', [
            'table' => $table,
            'fields' => $auditFields,
        ]);

        respond([
            'message' => 'Record updated',
            'table' => $table,
            'data' => $updated ? hydrateRow($updated) : null,
            'last_saved_at' => date('Y-m-d H:i:s'),
        ]);
    }

    if ($action === 'restore') {
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];

        if ($table === 'user_allowed_tables') {
            if ($userId !== 1 && !hasTablePermission($conn, $userId, 'users')) {
                respond(['error' => 'Access denied: No permission to manage user permissions'], 403);
            }
        } elseif ($table !== 'users' && !hasTablePermission($conn, $userId, $table)) {
            respond(['error' => 'Access denied: No permission to restore records in this table'], 403);
        }

        $id = $_GET['id'] ?? $body['id'] ?? null;
        if ($id === null || $id === '') {
            respond(['error' => 'Missing id'], 400);
        }

        if (!isset($schema['columns']['deleted_at'])) {
            respond(['error' => 'Restore is not supported for this table'], 400);
        }

        $whereClause = "`$primaryKey` = ?";
        if (isset($schema['columns']['user_id']) && $table !== 'user_allowed_tables') {
            $whereClause .= " AND `user_id` = $userId";
        }

        $beforeStmt = $conn->prepare(sprintf('SELECT * FROM `%s` WHERE %s LIMIT 1', $table, $whereClause));
        $beforeStmt->bind_param('s', $id);
        $beforeStmt->execute();
        $row = $beforeStmt->get_result()->fetch_assoc();
        $beforeStmt->close();

        if (!$row) {
            respond(['error' => 'Record not found'], 404);
        }

        $sql = sprintf('UPDATE `%s` SET `deleted_at` = NULL WHERE %s AND `deleted_at` IS NOT NULL', $table, $whereClause);
        $stmt = $conn->prepare($sql);
        $stmt->bind_param('s', $id);
        $stmt->execute();

        logCrudOperation($conn, "Restored {$table} record ID {$id}", $table, (int) $id, $userId, $user['name'] ?? '', [
            'table' => $table,
            'restored_id' => $id,
            'record' => $row ? redactAuditRecord($row) : null,
            'restored' => true,
        ]);

        respond([
            'message' => 'Record restored',
            'table' => $table,
            'restored' => $stmt->affected_rows > 0,
        ]);
    }

    if ($action === 'delete') {
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];

        // Check if user has permission to access this table
        if ($table === 'user_allowed_tables') {
            if ($userId !== 1 && !hasTablePermission($conn, $userId, 'users')) {
                respond(['error' => 'Access denied: No permission to manage user permissions'], 403);
            }
        } elseif ($table !== 'users' && !hasTablePermission($conn, $userId, $table)) {
            respond(['error' => 'Access denied: No permission to delete records from this table'], 403);
        }

        $id = $_GET['id'] ?? $body['id'] ?? null;
        if ($id === null || $id === '') {
            respond(['error' => 'Missing id'], 400);
        }

        // Check ownership if table has user_id
        $whereClause = "`$primaryKey` = ?";
        if (isset($schema['columns']['user_id']) && $table !== 'user_allowed_tables') {
            $whereClause .= " AND `user_id` = $userId";
        }

        $beforeStmt = $conn->prepare(sprintf('SELECT * FROM `%s` WHERE %s LIMIT 1', $table, $whereClause));
        $beforeStmt->bind_param('s', $id);
        $beforeStmt->execute();
        $deletedRow = $beforeStmt->get_result()->fetch_assoc();
        $beforeStmt->close();

        $hasDeletedAt = isset($schema['columns']['deleted_at']);
        $forceHardDelete = ($_GET['hard'] ?? $body['hard'] ?? '') === '1';

        if ($hasDeletedAt && !$forceHardDelete) {
            $sql = sprintf('UPDATE `%s` SET `deleted_at` = NOW() WHERE %s AND `deleted_at` IS NULL', $table, $whereClause);
            $stmt = $conn->prepare($sql);
            $stmt->bind_param('s', $id);
            $stmt->execute();
            $did = $stmt->affected_rows > 0;

            logCrudOperation($conn, "Soft-deleted {$table} record ID {$id}", $table, (int) $id, $userId, $user['name'] ?? '', [
                'table' => $table,
                'deleted_id' => $id,
                'record' => $deletedRow ? redactAuditRecord($deletedRow) : null,
                'soft_delete' => true,
            ]);

            respond([
                'message' => 'Record moved to trash',
                'table' => $table,
                'deleted' => $did,
                'softDeleted' => true,
            ]);
        }

        $sql = sprintf('DELETE FROM `%s` WHERE %s', $table, $whereClause);
        $stmt = $conn->prepare($sql);
        $stmt->bind_param('s', $id);
        $stmt->execute();

        // Log CRUD operation
        logCrudOperation($conn, "Deleted {$table} record ID {$id}", $table, (int) $id, $userId, $user['name'] ?? '', [
            'table' => $table,
            'deleted_id' => $id,
            'record' => $deletedRow ? redactAuditRecord($deletedRow) : null,
        ]);

        respond([
            'message' => 'Record deleted',
            'table' => $table,
            'deleted' => $stmt->affected_rows > 0,
        ]);
    }

    if ($action === 'advanceworkflow') {
        $user = requireAuth($conn);
        $userId = (int) $_SESSION['user_id'];
        $id = $_GET['id'] ?? $body['id'] ?? null;
        if ($id === null || $id === '') {
            respond(['error' => 'Missing result id'], 400);
        }

        $stmt = $conn->prepare('SELECT `id`, `status`, `payload_json` FROM `test_results` WHERE `id` = ? AND `deleted_at` IS NULL LIMIT 1');
        $stmt->bind_param('s', $id);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        if (!$row) {
            respond(['error' => 'Result not found'], 404);
        }

        $stages = ['received', 'tested', 'checked', 'approved'];
        $stage = (string) ($row['status'] ?? 'received');
        $payload = json_decode((string) ($row['payload_json'] ?? '{}'), true);
        if (is_array($payload) && !empty($payload['workflowStage'])) {
            $stage = (string) $payload['workflowStage'];
        }
        if (!in_array($stage, $stages, true)) {
            $stage = 'received';
        }
        $index = array_search($stage, $stages, true);
        if ($index === false || $index >= count($stages) - 1) {
            respond(['message' => 'Already at final stage', 'stage' => 'approved'], 200);
        }
        $next = $stages[$index + 1];

        // Staff roles (staff_roles table): checking needs checker/signatory,
        // approval needs signatory. Admin (id=1) bypasses. When the table is
        // missing (migration not run) the role is null and no role gate applies.
        $role = null;
        try {
            $roleStmt = $conn->prepare('SELECT `role` FROM `staff_roles` WHERE `user_id` = ? LIMIT 1');
            $roleStmt->bind_param('i', $userId);
            $roleStmt->execute();
            $roleRow = $roleStmt->get_result()->fetch_assoc();
            $roleStmt->close();
            $role = $roleRow ? (string) $roleRow['role'] : 'technician';
        } catch (Throwable $e) {
            $role = null;
        }
        $isAdmin = ($user['id'] ?? 0) === 1;
        if (!$isAdmin && $role !== null) {
            if ($next === 'checked' && !in_array($role, ['checker', 'signatory'], true)) {
                respond(['error' => 'Only a checker or signatory can mark a record as checked'], 403);
            }
            if ($next === 'approved' && $role !== 'signatory') {
                respond(['error' => 'Only a signatory can approve a record'], 403);
            }
        }

        // Tester cannot check their own record (tester stored in payload_json.testedBy).
        $testedBy = is_array($payload) && !empty($payload['testedBy']) ? (string) $payload['testedBy'] : '';
        if ($next === 'checked' && $testedBy !== '' && strcasecmp($testedBy, (string) ($user['name'] ?? '')) === 0 && !$isAdmin) {
            respond(['error' => 'You cannot check a record you tested yourself'], 403);
        }

        $payload = is_array($payload) ? $payload : [];
        $payload['workflowStage'] = $next;
        $encoded = json_encode($payload);
        $setSql = 'UPDATE `test_results` SET `status` = ?, `payload_json` = ?';
        $params = [$next, $encoded];
        if ($next === 'checked') {
            $setSql .= ', `checked_by` = ?, `checked_at` = NOW()';
            $params[] = $user['name'] ?? '';
        } elseif ($next === 'approved') {
            $setSql .= ', `approved_by` = ?, `approved_at` = NOW()';
            $params[] = $user['name'] ?? '';
        }
        $setSql .= ' WHERE `id` = ?';
        $params[] = $id;
        $update = $conn->prepare($setSql);
        $types = str_repeat('s', count($params));
        $update->bind_param($types, ...$params);
        $update->execute();
        $update->close();

        logCrudOperation($conn, "Advanced workflow for result ID {$id} to {$next}", 'test_results', (int) $id, $userId, $user['name'] ?? '', [
            'table' => 'test_results',
            'result_id' => $id,
            'from' => $stage,
            'to' => $next,
        ]);

        respond(['message' => 'Workflow advanced', 'stage' => $next, 'resultId' => $id]);
    }

    respond(['error' => 'Unsupported action'], 405);
} catch (Throwable $e) {
    error_log('Unhandled API exception: action=' . apiLogAction() . ', type=' . get_class($e));

    respond([
        'error' => 'Server error',
        'message' => $e->getMessage(),
    ], 500);
}
