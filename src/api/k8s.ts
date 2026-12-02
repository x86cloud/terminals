import { invoke } from '@tauri-apps/api/core'
import type {
    K8sAiGenerateYamlReq,
    K8sAiYamlResult,
    K8sApplyResult,
    K8sConfigMapInfo,
    K8sDeleteResult,
    K8sDeploymentInfo,
    K8sIngressInfo,
    K8sNamespaceInfo,
    K8sNodeInfo,
    K8sOrchestrationRecord,
    K8sOverview,
    K8sPVCInfo,
    K8sPodInfo,
    K8sSecretInfo,
    K8sServiceInfo,
    KubeconfigContextInfo,
    ServerConfig,
} from '../types'

export const k8sApi = {
    k8sConnect: (id: string): Promise<boolean> => invoke<boolean>('k8s_connect', { id }),
    k8sClose: (id: string): Promise<void> => invoke<void>('k8s_close', { id }),
    k8sTestConnection: (cfg: ServerConfig): Promise<string> =>
        invoke<string>('k8s_test_connection', { cfg }),
    k8sParseKubeconfig: (data: string, path: string): Promise<KubeconfigContextInfo> =>
        invoke<KubeconfigContextInfo>('k8s_parse_kubeconfig', { data, path }),
    k8sPing: (id: string): Promise<string> => invoke<string>('k8s_ping', { id }),
    k8sGetOverview: (id: string): Promise<K8sOverview> =>
        invoke<K8sOverview>('k8s_get_overview', { id }),
    k8sListNamespaces: (id: string): Promise<K8sNamespaceInfo[]> =>
        invoke<K8sNamespaceInfo[]>('k8s_list_namespaces', { id }).then((r) => r || []),
    k8sListNodes: (id: string): Promise<K8sNodeInfo[]> =>
        invoke<K8sNodeInfo[]>('k8s_list_nodes', { id }).then((r) => r || []),
    k8sListPods: (id: string, namespace: string): Promise<K8sPodInfo[]> =>
        invoke<K8sPodInfo[]>('k8s_list_pods', { id, namespace }).then((r) => r || []),
    k8sGetPodLogs: (
        id: string,
        namespace: string,
        podName: string,
        containerName: string,
        tail: number,
        timestamps: boolean
    ): Promise<string> =>
        invoke<string>('k8s_get_pod_logs', {
            id,
            namespace,
            podName,
            containerName,
            tail,
            timestamps,
        }),
    k8sDeletePod: (id: string, namespace: string, podName: string): Promise<void> =>
        invoke<void>('k8s_delete_pod', { id, namespace, podName }),
    k8sListDeployments: (id: string, namespace: string): Promise<K8sDeploymentInfo[]> =>
        invoke<K8sDeploymentInfo[]>('k8s_list_deployments', { id, namespace }).then((r) => r || []),
    k8sScaleDeployment: (
        id: string,
        namespace: string,
        name: string,
        replicas: number
    ): Promise<void> =>
        invoke<void>('k8s_scale_deployment', { id, namespace, name, replicas }),
    k8sRestartDeployment: (id: string, namespace: string, name: string): Promise<void> =>
        invoke<void>('k8s_restart_deployment', { id, namespace, name }),
    k8sDeleteDeployment: (id: string, namespace: string, name: string): Promise<void> =>
        invoke<void>('k8s_delete_deployment', { id, namespace, name }),
    k8sListServices: (id: string, namespace: string): Promise<K8sServiceInfo[]> =>
        invoke<K8sServiceInfo[]>('k8s_list_services', { id, namespace }).then((r) => r || []),
    k8sDeleteService: (id: string, namespace: string, name: string): Promise<void> =>
        invoke<void>('k8s_delete_service', { id, namespace, name }),
    k8sListIngresses: (id: string, namespace: string): Promise<K8sIngressInfo[]> =>
        invoke<K8sIngressInfo[]>('k8s_list_ingresses', { id, namespace }).then((r) => r || []),
    k8sDeleteIngress: (id: string, namespace: string, name: string): Promise<void> =>
        invoke<void>('k8s_delete_ingress', { id, namespace, name }),
    k8sListConfigMaps: (id: string, namespace: string): Promise<K8sConfigMapInfo[]> =>
        invoke<K8sConfigMapInfo[]>('k8s_list_config_maps', { id, namespace }).then((r) => r || []),
    k8sDeleteConfigMap: (id: string, namespace: string, name: string): Promise<void> =>
        invoke<void>('k8s_delete_config_map', { id, namespace, name }),
    k8sListSecrets: (id: string, namespace: string): Promise<K8sSecretInfo[]> =>
        invoke<K8sSecretInfo[]>('k8s_list_secrets', { id, namespace }).then((r) => r || []),
    k8sDeleteSecret: (id: string, namespace: string, name: string): Promise<void> =>
        invoke<void>('k8s_delete_secret', { id, namespace, name }),
    k8sListPVCs: (id: string, namespace: string): Promise<K8sPVCInfo[]> =>
        invoke<K8sPVCInfo[]>('k8s_list_pvcs', { id, namespace }).then((r) => r || []),
    k8sDeletePVC: (id: string, namespace: string, name: string): Promise<void> =>
        invoke<void>('k8s_delete_pvc', { id, namespace, name }),
    k8sCreateNamespace: (id: string, name: string): Promise<void> =>
        invoke<void>('k8s_create_namespace', { id, name }),
    k8sDeleteNamespace: (id: string, name: string): Promise<void> =>
        invoke<void>('k8s_delete_namespace', { id, name }),
    k8sGetResourceYAML: (
        id: string,
        kind: string,
        namespace: string,
        name: string
    ): Promise<string> =>
        invoke<string>('k8s_get_resource_yaml', { id, kind, namespace, name }),
    k8sExecStart: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        command: string,
        cols: number,
        rows: number
    ): Promise<string> =>
        invoke<string>('k8s_exec_start', {
            id,
            namespace,
            podName,
            container,
            command,
            cols,
            rows,
        }),
    k8sExecWrite: (execId: string, data: string): Promise<void> =>
        invoke<void>('k8s_exec_write', { execId, data }),
    k8sExecResize: (execId: string, cols: number, rows: number): Promise<void> =>
        invoke<void>('k8s_exec_resize', { execId, cols, rows }),
    k8sExecClose: (execId: string): Promise<void> =>
        invoke<void>('k8s_exec_close', { execId }),
    k8sApplyYAML: (id: string, yamlContent: string): Promise<K8sApplyResult[]> =>
        invoke<K8sApplyResult[]>('k8s_apply_yaml', { id, yamlContent }).then((r) => r || []),
    k8sDeleteYAML: (id: string, yamlContent: string): Promise<K8sDeleteResult[]> =>
        invoke<K8sDeleteResult[]>('k8s_delete_yaml', { id, yamlContent }).then((r) => r || []),
    k8sListOrchestrationRecords: (serverId: string): Promise<K8sOrchestrationRecord[]> =>
        invoke<K8sOrchestrationRecord[]>('k8s_list_orchestration_records', { serverId }).then(
            (r) => r || []
        ),
    k8sGetOrchestrationRecord: (id: string): Promise<K8sOrchestrationRecord | null> =>
        invoke<K8sOrchestrationRecord | null>('k8s_get_orchestration_record', { id }),
    k8sApplyOrchestration: (
        serverId: string,
        record: K8sOrchestrationRecord
    ): Promise<K8sApplyResult[]> =>
        invoke<K8sApplyResult[]>('k8s_apply_orchestration', { serverId, record }).then(
            (r) => r || []
        ),
    k8sOfflineOrchestration: (
        serverId: string,
        recordId: string,
        deleteLocalFile: boolean
    ): Promise<K8sDeleteResult[]> =>
        invoke<K8sDeleteResult[]>('k8s_offline_orchestration', {
            serverId,
            recordId,
            deleteLocalFile,
        }).then((r) => r || []),
    k8sDeleteOrchestrationRecordOnly: (recordId: string): Promise<void> =>
        invoke<void>('k8s_delete_orchestration_record_only', { recordId }),
    k8sAiGenerateYaml: (req: K8sAiGenerateYamlReq): Promise<K8sAiYamlResult> =>
        invoke<K8sAiYamlResult>('k8s_ai_generate_yaml', { req }),
    k8sAiCancelYaml: (requestId: string): Promise<void> =>
        invoke<void>('k8s_ai_cancel_yaml', { requestId }),
    k8sListContainerFiles: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        path: string
    ): Promise<import('@/types').ContainerDirListing> =>
        invoke<import('@/types').ContainerDirListing>('k8s_list_container_files', {
            id,
            namespace,
            podName,
            container,
            path,
        }),
    k8sReadContainerFile: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        path: string
    ): Promise<string> =>
        invoke<string>('k8s_read_container_file', {
            id,
            namespace,
            podName,
            container,
            path,
        }),
    k8sWriteContainerFile: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        path: string,
        content: string
    ): Promise<void> =>
        invoke<void>('k8s_write_container_file', {
            id,
            namespace,
            podName,
            container,
            path,
            content,
        }),
    k8sUploadContainerFiles: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        remoteDir: string
    ): Promise<number> =>
        invoke<number>('k8s_upload_container_files', {
            id,
            namespace,
            podName,
            container,
            remoteDir,
        }),
    k8sUploadContainerData: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        remotePath: string,
        dataBase64: string
    ): Promise<void> =>
        invoke<void>('k8s_upload_container_data', {
            id,
            namespace,
            podName,
            container,
            remotePath,
            dataBase64,
        }),
    k8sDownloadContainerFile: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        remotePath: string
    ): Promise<string> =>
        invoke<string>('k8s_download_container_file', {
            id,
            namespace,
            podName,
            container,
            remotePath,
        }),
    k8sMkdirContainer: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        path: string
    ): Promise<void> =>
        invoke<void>('k8s_mkdir_container', { id, namespace, podName, container, path }),
    k8sCreateContainerFile: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        path: string
    ): Promise<void> =>
        invoke<void>('k8s_create_container_file', { id, namespace, podName, container, path }),
    k8sRenameContainerPath: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        oldPath: string,
        newPath: string
    ): Promise<void> =>
        invoke<void>('k8s_rename_container_path', {
            id,
            namespace,
            podName,
            container,
            oldPath,
            newPath,
        }),
    k8sRemoveContainerPaths: (
        id: string,
        namespace: string,
        podName: string,
        container: string,
        paths: string[]
    ): Promise<void> =>
        invoke<void>('k8s_remove_container_paths', {
            id,
            namespace,
            podName,
            container,
            paths,
        }),
}
