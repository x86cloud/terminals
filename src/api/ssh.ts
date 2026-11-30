import { invoke } from '@tauri-apps/api/core'
import type {
    DirListing,
    SSHCronItem,
    SSHDashboardInfo,
    SSHProcessInfo,
    SSHServiceInfo,
    ServerConfig,
    SessionInfo,
    Transfer,
    UploadEstimate,
} from '../types'

const resizeTerminal = (sessionId: string, cols: number, rows: number): Promise<void> =>
    invoke<void>('ssh_resize_terminal', { sessionId, cols, rows })

const renamePath = (sessionId: string, target: string, newName: string): Promise<void> =>
    invoke<void>('sftp_rename_path', { sessionId, target, newName })

export const sshApi = {
    // 会话
    listSessions: (): Promise<SessionInfo[]> =>
        invoke<SessionInfo[]>('list_sessions').then((r) => r || []),
    connect: (serverId: string, cols: number, rows: number): Promise<SessionInfo> =>
        invoke<SessionInfo>('ssh_connect', { serverId, cols, rows }),
    connectWithConfig: (cfg: ServerConfig, cols: number, rows: number): Promise<SessionInfo> =>
        invoke<SessionInfo>('ssh_connect_with_config', { cfg, cols, rows }),
    sshTestConnection: (cfg: ServerConfig): Promise<{ connected: boolean; pingMs: number }> =>
        invoke<{ connected: boolean; pingMs: number }>('ssh_test_connection', { cfg }).then(
            (r) => r || { connected: true, pingMs: 0 }
        ),
    disconnect: (sessionId: string): Promise<void> =>
        invoke<void>('ssh_disconnect', { sessionId }),
    reconnect: (sessionId: string, cols: number, rows: number): Promise<SessionInfo> =>
        invoke<SessionInfo>('ssh_reconnect', { sessionId, cols, rows }),
    sshCheckConnection: (sessionId: string): Promise<boolean> =>
        invoke<boolean>('ssh_check_connection', { sessionId }),
    sendInput: (sessionId: string, data: string): Promise<void> =>
        invoke<void>('ssh_send_input', { sessionId, data }),
    resizeTerminal,
    resize: resizeTerminal,
    terminalAttach: (sessionId: string, cols?: number, rows?: number): Promise<void> =>
        invoke<void>('ssh_terminal_attach', { sessionId, cols: cols || 0, rows: rows || 0 }),

    // SFTP
    listDir: (sessionId: string, dir: string): Promise<DirListing> =>
        invoke<DirListing>('sftp_list_dir', { sessionId, dir }),
    homeDir: (sessionId: string): Promise<string> =>
        invoke<string>('sftp_home_dir', { sessionId }),
    makeDir: (sessionId: string, parent: string, name: string): Promise<void> =>
        invoke<void>('sftp_make_dir', { sessionId, parent, name }),
    removePath: (sessionId: string, target: string): Promise<void> =>
        invoke<void>('sftp_remove_path', { sessionId, target }),
    removePaths: (sessionId: string, targets: string[]): Promise<void> =>
        invoke<void>('sftp_remove_paths', { sessionId, targets }),
    renamePath,
    rename: renamePath,
    readRemoteFile: (sessionId: string, remotePath: string): Promise<string> =>
        invoke<string>('sftp_read_remote_file', { sessionId, remotePath }),
    writeRemoteFile: (sessionId: string, remotePath: string, content: string): Promise<void> =>
        invoke<void>('sftp_write_remote_file', { sessionId, remotePath, content }),

    // 本地文件与传输
    chooseLocalFiles: (): Promise<string[]> =>
        invoke<string[]>('sftp_choose_local_files').then((r) => r || []),
    chooseLocalFolder: (): Promise<string> => invoke<string>('sftp_choose_local_folder'),
    saveMysqlFile: (defaultName: string): Promise<string> =>
        invoke<string>('sftp_save_mysql_file', { defaultName }),
    readLocalFile: (filePath: string): Promise<string> =>
        invoke<string>('sftp_read_local_file', { filePath }),
    writeLocalFile: (filePath: string, content: string): Promise<void> =>
        invoke<void>('sftp_write_local_file', { filePath, content }),
    readLocalFileBase64: (filePath: string): Promise<string> =>
        invoke<string>('sftp_read_local_file_base64', { filePath }),
    uploadPaths: (sessionId: string, remoteDir: string, localPaths: string[]): Promise<void> =>
        invoke<void>('sftp_upload_paths', { sessionId, remoteDir, localPaths }),
    uploadData: (sessionId: string, remoteDir: string, name: string, base64Data: string): Promise<void> =>
        invoke<void>('sftp_upload_data', { sessionId, remoteDir, name, base64Data }),
    beginDropUpload: (
        sessionId: string,
        remoteDir: string,
        name: string,
        totalSize: number
    ): Promise<string> =>
        invoke<string>('sftp_begin_drop_upload', { sessionId, remoteDir, name, totalSize }),
    dropUploadMkdir: (uploadId: string, relativeDir: string): Promise<void> =>
        invoke<void>('sftp_drop_upload_mkdir', { uploadId, relativeDir }),
    dropUploadWriteChunk: (
        uploadId: string,
        relativePath: string,
        dataBase64: string,
        isFirstChunk: boolean,
        isLastChunk: boolean
    ): Promise<void> =>
        invoke<void>('sftp_drop_upload_write_chunk', {
            uploadId,
            relativePath,
            dataBase64,
            isFirstChunk,
            isLastChunk,
        }),
    finishDropUpload: (uploadId: string, errorMsg?: string | null): Promise<void> =>
        invoke<void>('sftp_finish_drop_upload', { uploadId, errorMsg: errorMsg ?? null }),
    estimateUpload: (sessionId: string, remoteDir: string, localPaths: string[]): Promise<UploadEstimate> =>
        invoke<UploadEstimate>('sftp_estimate_upload', { sessionId, remoteDir, localPaths }),
    estimateUploadData: (sessionId: string, remoteDir: string, dataSize: number): Promise<UploadEstimate> =>
        invoke<UploadEstimate>('sftp_estimate_upload_data', { sessionId, remoteDir, dataSize }),
    downloadPaths: (sessionId: string, remotePaths: string[]): Promise<void> =>
        invoke<void>('sftp_download_paths', { sessionId, remotePaths }),
    downloadTo: (sessionId: string, remotePaths: string[], localDir: string): Promise<void> =>
        invoke<void>('sftp_download_to', { sessionId, remotePaths, localDir }),
    listTransfers: (): Promise<Transfer[]> =>
        invoke<Transfer[]>('sftp_list_transfers').then((r) => r || []),
    cancelTransfer: (id: string): Promise<void> =>
        invoke<void>('sftp_cancel_transfer', { id }),
    clearFinishedTransfers: (): Promise<void> =>
        invoke<void>('sftp_clear_finished_transfers'),

    // SSH 扩展运维
    sshDashboardStats: (sessionId: string): Promise<SSHDashboardInfo> =>
        invoke<SSHDashboardInfo>('ssh_dashboard_stats', { sessionId }),
    sshProcessList: (sessionId: string): Promise<SSHProcessInfo[]> =>
        invoke<SSHProcessInfo[]>('ssh_process_list', { sessionId }).then((r) => r || []),
    sshKillProcess: (sessionId: string, pid: number): Promise<void> =>
        invoke<void>('ssh_kill_process', { sessionId, pid }),
    sshServiceList: (sessionId: string): Promise<SSHServiceInfo[]> =>
        invoke<SSHServiceInfo[]>('ssh_service_list', { sessionId }).then((r) => r || []),
    sshControlService: (sessionId: string, serviceName: string, action: string): Promise<void> =>
        invoke<void>('ssh_control_service', { sessionId, serviceName, action }),
    sshServiceLogs: (sessionId: string, serviceName: string): Promise<string> =>
        invoke<string>('ssh_service_logs', { sessionId, serviceName }),
    sshCronList: (sessionId: string): Promise<SSHCronItem[]> =>
        invoke<SSHCronItem[]>('ssh_cron_list', { sessionId }).then((r) => r || []),
    sshSaveCronList: (sessionId: string, items: SSHCronItem[]): Promise<void> =>
        invoke<void>('ssh_save_cron_list', { sessionId, items }),
    sshRunCronCommand: (sessionId: string, command: string): Promise<string> =>
        invoke<string>('ssh_run_cron_command', { sessionId, command }),
}
