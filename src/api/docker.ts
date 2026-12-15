import { invoke } from '@tauri-apps/api/core'
import type {
    DockerAiComposeResult,
    DockerAiGenerateComposeReq,
    DockerComposeDeployReq,
    DockerComposeRecord,
    DockerComposeStackInfo,
    DockerContainerInfo,
    DockerCreateContainerReq,
    DockerImageInfo,
    DockerNetworkInfo,
    DockerOverview,
    DockerPruneReport,
    DockerVolumeInfo,
    ServerConfig,
} from '../types'

export const dockerApi = {
    dockerConnect: (id: string): Promise<boolean> => invoke<boolean>('docker_connect', { id }),
    dockerClose: (id: string): Promise<void> => invoke<void>('docker_close', { id }),
    dockerTestConnection: (cfg: ServerConfig): Promise<string> =>
        invoke<string>('docker_test_connection', { cfg }),
    dockerPing: (id: string): Promise<string> => invoke<string>('docker_ping', { id }),
    dockerGetOverview: (id: string): Promise<DockerOverview> =>
        invoke<DockerOverview>('docker_get_overview', { id }),
    dockerListContainers: (id: string, all: boolean): Promise<DockerContainerInfo[]> =>
        invoke<DockerContainerInfo[]>('docker_list_containers', { id, all }).then((r) => r || []),
    dockerControlContainer: (id: string, containerId: string, action: string): Promise<void> =>
        invoke<void>('docker_control_container', { id, containerId, action }),
    dockerInspectContainer: (id: string, containerId: string): Promise<string> =>
        invoke<string>('docker_inspect_container', { id, containerId }),
    dockerGetContainerLogs: (
        id: string,
        containerId: string,
        tail: number,
        timestamps: boolean
    ): Promise<string> =>
        invoke<string>('docker_get_container_logs', { id, containerId, tail, timestamps }),
    dockerStartLogStream: (
        id: string,
        containerId: string,
        streamId: string,
        tail: number,
        timestamps: boolean,
        follow: boolean
    ): Promise<string> =>
        invoke<string>('docker_logs_stream_start', {
            id,
            containerId,
            streamId,
            tail,
            timestamps,
            follow,
        }),
    dockerStopLogStream: (streamId: string): Promise<void> =>
        invoke<void>('docker_logs_stream_stop', { streamId }),
    dockerCreateContainer: (id: string, req: DockerCreateContainerReq): Promise<string> =>
        invoke<string>('docker_create_container', { id, req }),
    dockerListImages: (id: string): Promise<DockerImageInfo[]> =>
        invoke<DockerImageInfo[]>('docker_list_images', { id }).then((r) => r || []),
    dockerInspectImage: (id: string, imageId: string): Promise<string> =>
        invoke<string>('docker_inspect_image', { id, imageId }),
    dockerPullImage: (id: string, imageName: string, pullId?: string): Promise<string> =>
        invoke<string>('docker_pull_image', { id, imageName, pullId }),
    dockerSaveImage: (
        id: string,
        imageIdOrTag: string,
        defaultFilename: string
    ): Promise<string> =>
        invoke<string>('docker_save_image', { id, imageIdOrTag, defaultFilename }),
    dockerLoadImage: (id: string): Promise<string> => invoke<string>('docker_load_image', { id }),
    dockerRemoveImage: (id: string, imageId: string, force: boolean): Promise<void> =>
        invoke<void>('docker_remove_image', { id, imageId, force }),
    dockerListVolumes: (id: string): Promise<DockerVolumeInfo[]> =>
        invoke<DockerVolumeInfo[]>('docker_list_volumes', { id }).then((r) => r || []),
    dockerCreateVolume: (
        id: string,
        name: string,
        driver: string,
        labels: Record<string, string>
    ): Promise<DockerVolumeInfo> =>
        invoke<DockerVolumeInfo>('docker_create_volume', { id, name, driver, labels }),
    dockerRemoveVolume: (id: string, name: string, force: boolean): Promise<void> =>
        invoke<void>('docker_remove_volume', { id, name, force }),
    dockerListNetworks: (id: string): Promise<DockerNetworkInfo[]> =>
        invoke<DockerNetworkInfo[]>('docker_list_networks', { id }).then((r) => r || []),
    dockerCreateNetwork: (id: string, name: string, driver: string): Promise<string> =>
        invoke<string>('docker_create_network', { id, name, driver }),
    dockerRemoveNetwork: (id: string, networkId: string): Promise<void> =>
        invoke<void>('docker_remove_network', { id, networkId }),
    dockerSystemPrune: (
        id: string,
        pruneContainers: boolean,
        pruneImages: boolean,
        pruneVolumes: boolean,
        pruneNetworks: boolean
    ): Promise<DockerPruneReport> =>
        invoke<DockerPruneReport>('docker_system_prune', {
            id,
            pruneContainers,
            pruneImages,
            pruneVolumes,
            pruneNetworks,
        }),

    // Docker Compose
    dockerListComposeStacks: (id: string): Promise<DockerComposeStackInfo[]> =>
        invoke<DockerComposeStackInfo[]>('docker_list_compose_stacks', { id }).then(
            (r) => r || []
        ),
    dockerGetComposeStack: (
        id: string,
        projectName: string
    ): Promise<DockerComposeStackInfo | null> =>
        invoke<DockerComposeStackInfo | null>('docker_get_compose_stack', { id, projectName }),
    dockerDeployComposeStack: (id: string, req: DockerComposeDeployReq): Promise<void> =>
        invoke<void>('docker_deploy_compose_stack', { id, req }),
    dockerControlComposeStack: (
        id: string,
        projectName: string,
        action: string,
        removeVolumes = false
    ): Promise<void> =>
        invoke<void>('docker_control_compose_stack', { id, projectName, action, removeVolumes }),
    dockerGetComposeStackLogs: (
        id: string,
        projectName: string,
        tail: number
    ): Promise<string> =>
        invoke<string>('docker_get_compose_stack_logs', { id, projectName, tail }),
    dockerListComposeRecords: (serverId: string): Promise<DockerComposeRecord[]> =>
        invoke<DockerComposeRecord[]>('docker_list_compose_records', { serverId }).then(
            (r) => r || []
        ),
    dockerGetComposeRecord: (id: string): Promise<DockerComposeRecord | null> =>
        invoke<DockerComposeRecord | null>('docker_get_compose_record', { id }),
    dockerSaveComposeRecord: (record: DockerComposeRecord): Promise<DockerComposeRecord | null> =>
        invoke<DockerComposeRecord | null>('docker_save_compose_record', { record }),
    dockerDeleteComposeRecord: (
        serverId: string,
        id: string,
        removeVolumes = false
    ): Promise<void> =>
        invoke<void>('docker_delete_compose_record', { serverId, id, removeVolumes }),
    dockerUpComposeStack: (
        serverId: string,
        record: DockerComposeRecord,
        forcePull = false,
        recreate = false,
        removeOrphans = true
    ): Promise<DockerComposeRecord | null> =>
        invoke<DockerComposeRecord | null>('docker_up_compose_stack', {
            serverId,
            record,
            forcePull,
            recreate,
            removeOrphans,
        }),
    dockerAiGenerateCompose: (
        req: DockerAiGenerateComposeReq
    ): Promise<DockerAiComposeResult> =>
        invoke<DockerAiComposeResult>('docker_ai_generate_compose', { req }),
    dockerAiCancelCompose: (requestId: string): Promise<void> =>
        invoke<void>('docker_ai_cancel_compose', { requestId }),
    dockerExecStart: (
        serverId: string,
        containerId: string,
        command: string,
        cols: number,
        rows: number
    ): Promise<string> =>
        invoke<string>('docker_exec_start', { serverId, containerId, command, cols, rows }),
    dockerExecWrite: (execId: string, data: string): Promise<void> =>
        invoke<void>('docker_exec_write', { execId, data }),
    dockerExecResize: (
        serverId: string,
        execId: string,
        cols: number,
        rows: number
    ): Promise<void> =>
        invoke<void>('docker_exec_resize', { serverId, execId, cols, rows }),
    dockerExecClose: (execId: string): Promise<void> =>
        invoke<void>('docker_exec_close', { execId }),
    dockerListContainerFiles: (
        id: string,
        containerId: string,
        path: string
    ): Promise<import('@/types').ContainerDirListing> =>
        invoke<import('@/types').ContainerDirListing>('docker_list_container_files', {
            id,
            containerId,
            path,
        }),
    dockerReadContainerFile: (id: string, containerId: string, path: string): Promise<string> =>
        invoke<string>('docker_read_container_file', { id, containerId, path }),
    dockerWriteContainerFile: (
        id: string,
        containerId: string,
        path: string,
        content: string
    ): Promise<void> =>
        invoke<void>('docker_write_container_file', { id, containerId, path, content }),
    dockerUploadContainerFiles: (
        id: string,
        containerId: string,
        remoteDir: string
    ): Promise<number> =>
        invoke<number>('docker_upload_container_files', { id, containerId, remoteDir }),
    dockerUploadContainerData: (
        id: string,
        containerId: string,
        remotePath: string,
        dataBase64: string
    ): Promise<void> =>
        invoke<void>('docker_upload_container_data', {
            id,
            containerId,
            remotePath,
            dataBase64,
        }),
    dockerDownloadContainerFile: (
        id: string,
        containerId: string,
        remotePath: string
    ): Promise<string> =>
        invoke<string>('docker_download_container_file', { id, containerId, remotePath }),
    dockerMkdirContainer: (id: string, containerId: string, path: string): Promise<void> =>
        invoke<void>('docker_mkdir_container', { id, containerId, path }),
    dockerCreateContainerFile: (id: string, containerId: string, path: string): Promise<void> =>
        invoke<void>('docker_create_container_file', { id, containerId, path }),
    dockerRenameContainerPath: (
        id: string,
        containerId: string,
        oldPath: string,
        newPath: string
    ): Promise<void> =>
        invoke<void>('docker_rename_container_path', { id, containerId, oldPath, newPath }),
    dockerRemoveContainerPaths: (
        id: string,
        containerId: string,
        paths: string[]
    ): Promise<void> =>
        invoke<void>('docker_remove_container_paths', { id, containerId, paths }),
}
