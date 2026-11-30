import { agentWikiApi } from './agentWiki'
import { dockerApi } from './docker'
import { k8sApi } from './k8s'
import { mongoApi } from './mongo'
import { mysqlApi } from './mysql'
import { postgresApi } from './postgres'
import { protocolApi } from './protocol'
import { redisApi } from './redis'
import { sshApi } from './ssh'
import { systemApi } from './system'

export type { ActiveConnectionInfo } from './system'
export {
    subscribe,
    emitEvent,
    registerNativeFileDrop,
    unregisterNativeFileDrop,
} from './events'

export const API = {
    ...systemApi,
    ...sshApi,
    ...redisApi,
    ...mysqlApi,
    ...postgresApi,
    ...mongoApi,
    ...protocolApi,
    ...dockerApi,
    ...k8sApi,
    ...agentWikiApi,
}
