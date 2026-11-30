export type AuthType = 'password' | 'key'
export const CONN_TYPES = [
    'ssh',
    'redis',
    'mysql',
    'mqtt',
    'mongo',
    'sqlite',
    'docker',
    'k8s',
    'postgres',
] as const
export type ConnType = (typeof CONN_TYPES)[number]

export interface ServerGroup {
    id: string
    name: string
}

export interface ServerConfig {
    id: string
    name: string
    groupId?: string
    host: string
    port: number
    username: string
    authType: AuthType
    password: string
    privateKey: string
    passphrase: string
    remark: string
    type?: ConnType
    db?: number
    // Redis 高级配置
    redisMode?: string
    redisSentinels?: string
    redisMasterName?: string
    redisClusterNodes?: string
    redisUsername?: string
    redisSerialization?: string
    redisPoolSize?: number
    redisMinIdleConns?: number
    redisMaxIdleConns?: number
    redisPoolTimeout?: number
    redisConnMaxIdleTime?: number
    redisConnMaxLifetime?: number
    redisDialTimeout?: number
    redisReadTimeout?: number
    redisWriteTimeout?: number
    redisMaxRetries?: number
    redisMinRetryBackoff?: number
    redisMaxRetryBackoff?: number
    redisBreakerThreshold?: number
    redisBreakerCooldown?: number
    database?: string
    clientId?: string
    useTLS?: boolean
    // MQTT 高级配置
    mqttProto?: string
    mqttKeepAlive?: number
    mqttConnectTimeout?: number
    mqttCleanSession?: boolean
    mqttAutoReconnect?: boolean
    mqttReconnectIntvl?: number
    mqttInsecure?: boolean
    mqttCACert?: string
    mqttClientCert?: string
    mqttClientKey?: string
    mqttWillTopic?: string
    mqttWillPayload?: string
    mqttWillQos?: number
    mqttWillRetained?: boolean
    // MySQL 高级配置
    mysqlMaxOpenConns?: number
    mysqlMaxIdleConns?: number
    mysqlConnMaxLifetime?: number
    mysqlTLS?: string
    mysqlSSLEnabled?: boolean
    mysqlSSHEnabled?: boolean
    mysqlSSHHost?: string
    mysqlSSHHostPort?: number
    mysqlSSHUser?: string
    mysqlSSHAuthType?: 'password' | 'key'
    mysqlSSHPassword?: string
    mysqlSSHKeyPath?: string
    mysqlSSHKeyData?: string
    mysqlSSHPassphrase?: string
    mysqlSSHProxyLocalPort?: number
    charset?: string
    sftpHome?: string
    // PostgreSQL 高级配置
    postgresDatabase?: string
    postgresSchema?: string
    postgresSSLMode?: 'disable' | 'require' | 'verify-ca' | 'verify-full'
    postgresMaxOpenConns?: number
    postgresMinIdleConns?: number
    postgresConnMaxLifetime?: number
    postgresConnMaxIdleTime?: number
    postgresConnectTimeout?: number
    postgresSSHEnabled?: boolean
    postgresSSHHost?: string
    postgresSSHHostPort?: number
    postgresSSHUser?: string
    postgresSSHAuthType?: 'password' | 'key'
    postgresSSHPassword?: string
    postgresSSHKeyPath?: string
    postgresSSHKeyData?: string
    postgresSSHPassphrase?: string
    // MongoDB 高级配置
    mongoUri?: string
    mongoURI?: string
    mongoAuthMode?: 'scram' | 'uri' | 'none'
    mongoSrv?: boolean
    mongoHosts?: string
    mongoDatabase?: string
    mongoAuthMech?: string
    mongoAuthSource?: string
    mongoReplicaSet?: string
    mongoReadPreference?: string
    mongoTlsEnabled?: boolean
    mongoTlsInsecure?: boolean
    mongoTlsCaCert?: string
    mongoTlsClientCert?: string
    mongoTlsClientKey?: string
    mongoMaxPoolSize?: number
    mongoMinPoolSize?: number
    mongoMaxConnIdleTime?: number
    mongoConnectTimeout?: number
    mongoServerSelectTimeout?: number
    mongoSocketTimeout?: number
    mongoCompressors?: string
    mongoAppName?: string
    // SQLite 本地文件配置
    sqlitePath?: string
    // Docker 专用配置
    dockerEndpointType?: 'unix' | 'tcp' | 'ssh'
    dockerSocketPath?: string
    dockerTlsEnabled?: boolean
    dockerTlsInsecure?: boolean
    dockerTlsCaCert?: string
    dockerTlsClientCert?: string
    dockerTlsClientKey?: string
    dockerSshHost?: string
    dockerSshPort?: number
    dockerSshUser?: string
    dockerSshAuthType?: AuthType
    dockerSshPassword?: string
    dockerSshKeyPath?: string
    dockerSshKeyData?: string
    dockerSshPassphrase?: string
    // Kubernetes (K8s) 专用配置
    k8sAuthMode?: 'kubeconfig' | 'direct' | (string & {})
    k8sKubeconfigData?: string
    k8sKubeconfigPath?: string
    k8sContext?: string
    k8sApiServer?: string
    k8sAuthType?: 'token' | 'cert' | 'none' | (string & {})
    k8sBearerToken?: string
    k8sCaData?: string
    k8sCertData?: string
    k8sKeyData?: string
    k8sInsecureSkipTLS?: boolean
    k8sNamespace?: string
    k8sSshEnabled?: boolean
    k8sSshHost?: string
    k8sSshPort?: number
    k8sSshUser?: string
    k8sSshAuthType?: AuthType
    k8sSshPassword?: string
    k8sSshKeyPath?: string
    k8sSshKeyData?: string
    k8sSshPassphrase?: string
    updatedAt: number
}

export function emptyServer(): ServerConfig {
    return {
        id: '',
        name: '',
        host: '',
        port: 22,
        username: 'root',
        authType: 'password',
        password: '',
        privateKey: '',
        passphrase: '',
        remark: '',
        type: 'ssh',
        db: 0,
        charset: 'utf8mb4',
        // Redis 高级参数默认值
        redisMode: 'single',
        redisSentinels: '',
        redisMasterName: 'mymaster',
        redisClusterNodes: '',
        redisUsername: '',
        redisSerialization: 'none',
        redisPoolSize: 10,
        redisMinIdleConns: 0,
        redisMaxIdleConns: 10,
        redisDialTimeout: 5,
        redisReadTimeout: 3,
        redisWriteTimeout: 3,
        redisMaxRetries: 3,
        redisBreakerThreshold: 5,
        redisBreakerCooldown: 10,
        // MQTT 高级参数默认值
        mqttProto: '3.1.1',
        mqttKeepAlive: 30,
        mqttConnectTimeout: 10,
        mqttCleanSession: true,
        mqttAutoReconnect: true,
        mqttReconnectIntvl: 5,
        mqttInsecure: false,
        mqttCACert: '',
        mqttClientCert: '',
        mqttClientKey: '',
        mqttWillTopic: '',
        mqttWillPayload: '',
        mqttWillQos: 0,
        mqttWillRetained: false,
        // MySQL 高级参数默认值
        mysqlMaxOpenConns: 10,
        mysqlMaxIdleConns: 5,
        mysqlConnMaxLifetime: 3600,
        mysqlTLS: '',
        mysqlSSLEnabled: false,
        mysqlSSHEnabled: false,
        mysqlSSHHost: '',
        mysqlSSHHostPort: 22,
        mysqlSSHUser: '',
        mysqlSSHKeyPath: '',
        mysqlSSHKeyData: '',
        mysqlSSHPassphrase: '',
        mysqlSSHProxyLocalPort: 13306,
        // MongoDB 高级参数默认值
        mongoUri: '',
        mongoSrv: false,
        mongoHosts: '',
        mongoDatabase: '',
        mongoAuthMech: 'SCRAM-SHA-256',
        mongoAuthSource: 'admin',
        mongoReplicaSet: '',
        mongoReadPreference: 'primary',
        mongoTlsEnabled: false,
        mongoTlsInsecure: false,
        mongoTlsCaCert: '',
        mongoTlsClientCert: '',
        mongoTlsClientKey: '',
        mongoMaxPoolSize: 100,
        mongoMinPoolSize: 0,
        mongoMaxConnIdleTime: 0,
        mongoConnectTimeout: 10,
        mongoServerSelectTimeout: 10,
        mongoCompressors: '',
        mongoAppName: 'xTerminal',
        // Docker 高级参数默认值
        dockerEndpointType: 'unix',
        dockerSocketPath: '',
        dockerTlsEnabled: false,
        dockerTlsInsecure: false,
        dockerTlsCaCert: '',
        dockerTlsClientCert: '',
        dockerTlsClientKey: '',
        dockerSshHost: '',
        dockerSshPort: 22,
        dockerSshUser: 'root',
        dockerSshAuthType: 'password',
        dockerSshPassword: '',
        dockerSshKeyPath: '',
        dockerSshKeyData: '',
        dockerSshPassphrase: '',
        updatedAt: 0,
    }
}

export type ReconnectUiState = 'connected' | 'reconnecting' | 'disconnected'

export interface ConnDisconnectedEvent {
    kind: string
    id: string
    code: string
    reason: string
    autoReconnecting: boolean
}

export interface ConnReconnectedEvent {
    kind: string
    id: string
}

export interface ConfigIOResult {
    success: boolean
    cancelled: boolean
    filePath: string
    serversCount: number
    groupsCount: number
    message: string
}
