import React from 'react'

export interface StackProps extends React.HTMLAttributes<HTMLDivElement> {
    direction?: 'row' | 'column'
    gap?: number | string
    align?: React.CSSProperties['alignItems']
    justify?: React.CSSProperties['justifyContent']
    wrap?: boolean
}

export function Stack({
    direction = 'column',
    gap = 8,
    align,
    justify,
    wrap = false,
    style,
    children,
    ...rest
}: StackProps) {
    return (
        <div
            style={{
                display: 'flex',
                flexDirection: direction,
                gap: typeof gap === 'number' ? `${gap}px` : gap,
                alignItems: align ?? (direction === 'row' ? 'center' : undefined),
                justifyContent: justify,
                flexWrap: wrap ? 'wrap' : undefined,
                ...style,
            }}
            {...rest}
        >
            {children}
        </div>
    )
}

export function Inline(props: Omit<StackProps, 'direction'>) {
    return <Stack direction="row" {...props} />
}
