import React from 'react'
import { Input, Button, Stack, Inline } from '@/components/ui'
import { FolderOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { errorMessage } from '@/utils'
import { BasicFields } from './BasicFields'
import { ServerFormProps } from './types'

export const SqliteForm: React.FC<ServerFormProps> = ({
    form,
    update,
    groups,
    setError,
}) => {
    const { t } = useTranslation(['server', 'common'])
    const handlePickSqlite = async () => {
        try {
            const path = await API.sqliteOpenFile()
            if (path) {
                update({ sqlitePath: path })
            }
        } catch (err) {
            const msg = errorMessage(err)
            if (msg) setError(msg)
        }
    }

    return (
        <Stack gap={14} style={{ width: '100%' }}>
            <BasicFields form={form} update={update} groups={groups} />

            <div>
                <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('server:sqlite.path')}</div>
                <Inline gap={6} style={{ width: '100%' }}>
                    <Input
                        style={{ flex: 1 }}
                        placeholder={t('server:sqlite.placeholder')}
                        value={form.sqlitePath || ''}
                        onChange={(e) => update({ sqlitePath: e.target.value })}
                    />
                    <Button icon={<FolderOpen size={14} />} onClick={handlePickSqlite}>
                        {t('server:browse')}
                    </Button>
                </Inline>
            </div>
        </Stack>
    )
}
