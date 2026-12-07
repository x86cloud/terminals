import { useMemo } from 'react'
import { Button, Input, Modal, Select } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { ConfirmModal, ConfirmState } from '@/components/Modal'
import { findTreeNode, getFolderOptions } from '../apiTypes'
import type { ApiTreeNode } from '../apiTypes'
import type { MoveModalState, NameModalState } from './ApiTreeNodeItem'

function collectDescendantFolderIds(nodes: ApiTreeNode[], targetId: string): Set<string> {
    const excluded = new Set<string>([targetId])
    const target = findTreeNode(nodes, targetId)
    if (!target || !target.isFolder) return excluded
    const walk = (children?: ApiTreeNode[]) => {
        if (!Array.isArray(children)) return
        for (const child of children) {
            if (child?.isFolder) {
                excluded.add(child.id)
                walk(child.children)
            }
        }
    }
    walk(target.children)
    return excluded
}

interface Props {
    apiTree: ApiTreeNode[]
    nameModal: NameModalState
    nameInputValue: string
    onNameInputChange: (val: string) => void
    onSaveNameModal: () => void
    onCancelNameModal: () => void
    moveModal: MoveModalState
    targetFolderSelect: string
    onTargetFolderChange: (val: string) => void
    onConfirmMove: () => void
    onCancelMoveModal: () => void
    confirm: ConfirmState
    onCancelConfirm: () => void
}

export default function ApiTreeModals({
    apiTree,
    nameModal,
    nameInputValue,
    onNameInputChange,
    onSaveNameModal,
    onCancelNameModal,
    moveModal,
    targetFolderSelect,
    onTargetFolderChange,
    onConfirmMove,
    onCancelMoveModal,
    confirm,
    onCancelConfirm,
}: Props) {
    const { t } = useTranslation(['api', 'common'])

    const folderSelectOptions = useMemo(() => {
        const rawOptions = getFolderOptions(apiTree || [])
        const excludedIds = moveModal.isFolder && moveModal.targetId
            ? collectDescendantFolderIds(apiTree || [], moveModal.targetId)
            : null
        const filtered = excludedIds
            ? rawOptions.filter((opt) => !excludedIds.has(opt.value))
            : rawOptions
        return [
            { label: t('api:tree.rootFolder', { defaultValue: '根目录 (最外层)' }), value: '__root__' },
            ...filtered,
        ]
    }, [apiTree, moveModal.isFolder, moveModal.targetId, t])

    return (
        <>
            <Modal
                title={nameModal.title}
                open={nameModal.open}
                onOpenChange={(open) => { if (!open) onCancelNameModal() }}
                destroyOnClose
                width={400}
                footer={
                    <>
                        <Button onClick={onCancelNameModal}>
                            {t('common:cancel', { defaultValue: '取消' })}
                        </Button>
                        <Button variant="primary" onClick={onSaveNameModal}>
                            {t('common:ok', { defaultValue: '确定' })}
                        </Button>
                    </>
                }
            >
                <div style={{ padding: '12px 0' }}>
                    <Input
                        style={{ height: 34 }}
                        placeholder={t('api:tree.inputNamePlaceholder', { defaultValue: '请输入名称' })}
                        value={nameInputValue}
                        autoFocus
                        spellCheck={false}
                        onValueChange={onNameInputChange}
                        onPressEnter={(e) => {
                            e.preventDefault()
                            onSaveNameModal()
                        }}
                    />
                </div>
            </Modal>

            <Modal
                title={t('api:tree.moveTargetTitle', {
                    name: moveModal.targetName,
                    defaultValue: `移动「${moveModal.targetName}」到`,
                })}
                open={moveModal.open}
                onOpenChange={(open) => { if (!open) onCancelMoveModal() }}
                destroyOnClose
                width={400}
                footer={
                    <>
                        <Button onClick={onCancelMoveModal}>
                            {t('common:cancel', { defaultValue: '取消' })}
                        </Button>
                        <Button variant="primary" onClick={onConfirmMove}>
                            {t('api:tree.confirmMove', { defaultValue: '确定移动' })}
                        </Button>
                    </>
                }
            >
                <div style={{ padding: '16px 0 8px' }}>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
                        {t('api:tree.selectTargetFolder', { defaultValue: '请选择目标分组：' })}
                    </div>
                    <Select
                        style={{ width: '100%' }}
                        value={targetFolderSelect}
                        onValueChange={onTargetFolderChange}
                        options={folderSelectOptions}
                    />
                </div>
            </Modal>

            <ConfirmModal state={confirm} onCancel={onCancelConfirm} />
        </>
    )
}
