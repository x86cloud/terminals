import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import s from './Form.module.less'

export interface FormRule {
    required?: boolean
    message?: string
    pattern?: RegExp
    min?: number
    max?: number
    validator?: (value: any, values: Record<string, any>) => void | Promise<void>
}

export interface FormInstance<T extends Record<string, any> = Record<string, any>> {
    getFieldValue: (name: keyof T) => any
    getFieldsValue: () => T
    setFieldValue: (name: keyof T, value: any) => void
    setFieldsValue: (values: Partial<T>) => void
    resetFields: () => void
    validateFields: () => Promise<T>
    /** Internal registration hooks */
    _registerField: (name: string, rules: FormRule[]) => () => void
    _subscribe: (listener: () => void) => () => void
    _setInitialValues: (values: Partial<T>) => void
    _getError: (name: string) => string | undefined
}

export function useForm<T extends Record<string, any> = Record<string, any>>(
    initial?: Partial<T>,
): FormInstance<T> {
    const storeRef = useRef<{
        values: Record<string, any>
        initialValues: Record<string, any>
        errors: Record<string, string | undefined>
        rules: Map<string, FormRule[]>
        listeners: Set<() => void>
    }>({
        values: { ...(initial || {}) },
        initialValues: { ...(initial || {}) },
        errors: {},
        rules: new Map(),
        listeners: new Set(),
    })

    const notify = () => {
        storeRef.current.listeners.forEach((fn) => fn())
    }

    const validateOne = async (name: string, val: any): Promise<string | undefined> => {
        const rules = storeRef.current.rules.get(name) || []
        for (const rule of rules) {
            if (rule.required) {
                const empty =
                    val === undefined ||
                    val === null ||
                    val === '' ||
                    (Array.isArray(val) && val.length === 0)
                if (empty) return rule.message || '此项为必填项'
            }
            if (rule.pattern && typeof val === 'string' && val && !rule.pattern.test(val)) {
                return rule.message || '格式不正确'
            }
            if (rule.min !== undefined && typeof val === 'string' && val.length < rule.min) {
                return rule.message || `至少 ${rule.min} 个字符`
            }
            if (rule.max !== undefined && typeof val === 'string' && val.length > rule.max) {
                return rule.message || `最多 ${rule.max} 个字符`
            }
            if (rule.validator) {
                try {
                    await rule.validator(val, storeRef.current.values)
                } catch (err: any) {
                    return err?.message || String(err) || rule.message || '校验未通过'
                }
            }
        }
        return undefined
    }

    const instanceRef = useRef<FormInstance<T> | null>(null)
    if (!instanceRef.current) {
        instanceRef.current = {
            getFieldValue: (name) => storeRef.current.values[name as string],
            getFieldsValue: () => ({ ...storeRef.current.values }) as T,
            setFieldValue: (name, value) => {
                const key = name as string
                storeRef.current.values[key] = value
                void validateOne(key, value).then((err) => {
                    storeRef.current.errors[key] = err
                    notify()
                })
                notify()
            },
            setFieldsValue: (values) => {
                Object.assign(storeRef.current.values, values)
                for (const key of Object.keys(values)) {
                    storeRef.current.errors[key] = undefined
                }
                notify()
            },
            resetFields: () => {
                storeRef.current.values = { ...storeRef.current.initialValues }
                storeRef.current.errors = {}
                notify()
            },
            validateFields: async () => {
                const nextErrors: Record<string, string | undefined> = {}
                let hasError = false
                for (const name of storeRef.current.rules.keys()) {
                    const err = await validateOne(name, storeRef.current.values[name])
                    if (err) {
                        hasError = true
                        nextErrors[name] = err
                    }
                }
                storeRef.current.errors = nextErrors
                notify()
                if (hasError) {
                    throw { errorFields: Object.entries(nextErrors).map(([name, err]) => ({ name: [name], errors: [err] })) }
                }
                return { ...storeRef.current.values } as T
            },
            _registerField: (name, rules) => {
                storeRef.current.rules.set(name, rules)
                return () => {
                    storeRef.current.rules.delete(name)
                }
            },
            _subscribe: (listener) => {
                storeRef.current.listeners.add(listener)
                return () => {
                    storeRef.current.listeners.delete(listener)
                }
            },
            _setInitialValues: (values) => {
                storeRef.current.initialValues = { ...values }
                if (Object.keys(storeRef.current.values).length === 0) {
                    storeRef.current.values = { ...values }
                }
            },
            _getError: (name) => storeRef.current.errors[name],
        }
    }

    return instanceRef.current
}

interface FormCtx {
    form: FormInstance<any>
    layout: 'vertical' | 'horizontal'
}

const FormContext = createContext<FormCtx | null>(null)

export function Form<T extends Record<string, any> = Record<string, any>>({
    form: externalForm,
    initialValues,
    layout = 'vertical',
    onFinish,
    className,
    style,
    children,
}: {
    form?: FormInstance<T>
    initialValues?: Partial<T>
    layout?: 'vertical' | 'horizontal'
    onFinish?: (values: T) => void | Promise<void>
    className?: string
    style?: React.CSSProperties
    children: React.ReactNode
}) {
    const internalForm = useForm<T>(initialValues)
    const form = externalForm || internalForm

    useEffect(() => {
        if (initialValues) {
            form._setInitialValues(initialValues)
        }
    }, [form, initialValues])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        try {
            const values = await form.validateFields()
            await onFinish?.(values)
        } catch {
            // validation errors already shown
        }
    }

    return (
        <FormContext.Provider value={{ form, layout }}>
            <form onSubmit={handleSubmit} className={`${s.form} ${className || ''}`} style={style}>
                {children}
            </form>
        </FormContext.Provider>
    )
}

export function FormItem({
    name,
    label,
    rules = [],
    required,
    extra,
    valuePropName = 'value',
    trigger = 'onValueChange',
    children,
    className,
    style,
}: {
    name?: string
    label?: React.ReactNode
    rules?: FormRule[]
    required?: boolean
    extra?: React.ReactNode
    valuePropName?: 'value' | 'checked'
    trigger?: string
    children: React.ReactNode
    className?: string
    style?: React.CSSProperties
}) {
    const ctx = useContext(FormContext)
    const [, forceRender] = useState(0)
    const triggerRerender = useCallback(() => forceRender((n) => n + 1), [])

    useEffect(() => {
        if (!ctx || !name) return
        const unsub = ctx.form._subscribe(triggerRerender)
        const unreg = ctx.form._registerField(name, rules)
        return () => {
            unsub()
            unreg()
        }
    }, [ctx, name, rules, triggerRerender])

    const isRequired = required ?? rules.some((r) => r.required)
    const error = ctx && name ? ctx.form._getError(name) : undefined

    let control = children
    if (ctx && name && React.isValidElement(children)) {
        const currentVal = ctx.form.getFieldValue(name)
        const injectedProps: Record<string, any> = {
            [valuePropName]: currentVal ?? (valuePropName === 'checked' ? false : ''),
            [trigger]: (nextVal: any) => {
                ctx.form.setFieldValue(name, nextVal)
                const origHandler = (children.props as any)?.[trigger]
                origHandler?.(nextVal)
            },
        }
        if (error) injectedProps.error = true
        control = React.cloneElement(children as React.ReactElement<any>, injectedProps)
    }

    return (
        <div
            className={`${s.item} ${ctx?.layout === 'horizontal' ? s.horizontal : ''} ${className || ''}`}
            style={style}
        >
            {label && (
                <label className={s.label}>
                    {isRequired && <span className={s.required}>*</span>}
                    {label}
                </label>
            )}
            <div className={s.controlWrap}>
                {control}
                {error && <div className={s.errorText}>{error}</div>}
                {extra && !error && <div className={s.extraText}>{extra}</div>}
            </div>
        </div>
    )
}
