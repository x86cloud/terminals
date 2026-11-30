import { Input, Table, Tag } from 'antd'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import s from '../StatusPanel.module.less'

interface ParamRow {
    key: string
    value: string
    section: string
}

interface Props {
    searchParam: string
    setSearchParam: (val: string) => void
    filteredParams: ParamRow[]
}

export default function MongoServerParamsSection({ searchParam, setSearchParam, filteredParams }: Props) {
    const { t } = useTranslation(['db', 'common'])

    return (
        <div className={s.sectionBox}>
            <div className={s.sectionHeader}>
                <span>{t('mongo.status.serverStatus.title', 'ServerStatus 参数实时检索')}</span>
                <Input
                    size="small"
                    placeholder={t('mongo.status.serverStatus.searchPlaceholder', '搜索参数名或值...')}
                    prefix={<Search size={12} style={{ color: 'var(--text-faint)' }} />}
                    value={searchParam}
                    onChange={(e) => setSearchParam(e.target.value)}
                    style={{ width: 220 }}
                    allowClear
                />
            </div>

            <Table
                size="small"
                rowKey="key"
                dataSource={filteredParams}
                pagination={{ pageSize: 50, size: 'small', showSizeChanger: false }}
                columns={[
                    {
                        title: t('mongo.status.serverStatus.colGroup', '所属分组'),
                        dataIndex: 'section',
                        width: 140,
                        render: (sec) => <Tag color="default">{sec}</Tag>,
                    },
                    {
                        title: t('mongo.status.serverStatus.colKey', '参数名称 (Key)'),
                        dataIndex: 'key',
                        width: 340,
                        render: (k) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{k}</span>,
                    },
                    {
                        title: t('mongo.status.serverStatus.colVal', '参数值 (Value)'),
                        dataIndex: 'value',
                        ellipsis: true,
                        render: (v) => <span style={{ fontFamily: 'monospace' }}>{v}</span>,
                    },
                ]}
            />
        </div>
    )
}
