import React from 'react'
import { Input, PasswordInput, InputNumber, RadioGroup, Button, Stack, Inline, Collapse } from '@/components/ui'
import { Key, Sliders } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { errorMessage } from '@/utils'
import { BasicFields } from './BasicFields'
import { ServerFormProps } from './types'

export const SshForm: React.FC<ServerFormProps> = ({
    form,
    update,
    groups,
    setError,
}) => {
    const { t } = useTranslation(['server', 'common'])

    const handlePickPrivateKey = async () => {
        try {
            const path = await API.selectPrivateKey()
            if (path) {
                update({ privateKey: path })
            }
        } catch (err) {
            const msg = errorMessage(err)
            if (msg) setError(msg)
        }
    }

    return (
        <Stack gap={14} style={{ width: '100%' }}>
            <BasicFields form={form} update={update} groups={groups} />

            {/* 标准 Host + Port */}
            <div style={{ display: 'grid', gridTemplateColumns: '3fr 1fr', gap: 12 }}>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('host')}</div>
                    <Input
                        placeholder={t('hostPlaceholder')}
                        value={form.host}
                        onChange={(e) => update({ host: e.target.value })}
                    />
                </div>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('port')}</div>
                    <InputNumber
                        min={1}
                        max={65535}
                        style={{ width: '100%' }}
                        value={form.port}
                        onValueChange={(val) => update({ port: val || 22 })}
                    />
                </div>
            </div>

            {/* 用户名与认证方式 */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('username')}</div>
                    <Input
                        placeholder={t('usernamePlaceholder')}
                        value={form.username}
                        onChange={(e) => update({ username: e.target.value })}
                    />
                </div>
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('authType')}</div>
                    <RadioGroup
                        variant="button"
                        value={form.authType || 'password'}
                        onValueChange={(val) => update({ authType: val })}
                        options={[
                            { label: t('authPassword'), value: 'password' },
                            { label: t('authKey'), value: 'key' },
                        ]}
                    />
                </div>
            </div>

            {form.authType === 'key' ? (
                <>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('privateKey')}</div>
                        <Inline gap={6} style={{ width: '100%' }}>
                            <Input
                                style={{ flex: 1 }}
                                placeholder={t('privateKeyPlaceholder')}
                                value={form.privateKey || ''}
                                onChange={(e) => update({ privateKey: e.target.value })}
                            />
                            <Button icon={<Key size={14} />} onClick={handlePickPrivateKey}>
                                {t('selectKeyFile')}
                            </Button>
                        </Inline>
                    </div>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('passphrase')}</div>
                        <PasswordInput
                            placeholder={t('passphrasePlaceholder')}
                            value={form.passphrase || ''}
                            onChange={(e) => update({ passphrase: e.target.value })}
                        />
                    </div>
                </>
            ) : (
                <div>
                    <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('password')}</div>
                    <PasswordInput
                        placeholder={t('passwordPlaceholder')}
                        value={form.password || ''}
                        onChange={(e) => update({ password: e.target.value })}
                    />
                </div>
            )}

            {/* 高级选项 */}
            <Collapse
                bordered={false}
                items={[
                    {
                        key: 'advanced',
                        label: (
                            <Inline gap={6}>
                                <Sliders size={13} />
                                <span style={{ fontSize: 13 }}>{t('advanced')}</span>
                            </Inline>
                        ),
                        children: (
                            <Stack gap={10} style={{ width: '100%' }}>
                                <div>
                                    <div style={{ fontSize: 12, marginBottom: 4 }}>{t('ssh.sftpHome')}</div>
                                    <Input
                                        placeholder={t('ssh.sftpHomePlaceholder')}
                                        value={form.sftpHome || ''}
                                        onChange={(e) => update({ sftpHome: e.target.value })}
                                    />
                                </div>
                            </Stack>
                        ),
                    },
                ]}
            />
        </Stack>
    )
}
