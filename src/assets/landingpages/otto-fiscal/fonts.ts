import localFont from 'next/font/local'

export const instrumentSerif = localFont({ src: [{ path: '../../../fonts/instrument-serif-400.woff2', weight: '400', style: 'normal' }], variable: '--font-instrument-serif', display: 'swap' })

export const montserrat = localFont({ src: [{ path: '../../../fonts/montserrat.woff2', weight: '100 900', style: 'normal' }], variable: '--font-montserrat', display: 'swap' })
