import { HTMLAttributes, ReactNode, forwardRef } from 'react'
import { cn } from '@/lib/utils'
import { Sparkles } from 'lucide-react'

interface PageHeaderProps extends HTMLAttributes<HTMLDivElement> {
  eyebrow?: string
  title: string
  highlight?: string
  desc?: string
  actions?: ReactNode
}

/**
 * Kepala halaman semua halaman app.
 *
 * Desktop sengaja dibedakan dari mobile: di layar lebar judul memakai skala
 * yang lebih besar dengan tracking ketat, deskripsi dibatasi kolom baca, dan
 * aksi tetap rata kanan-atas (bukan turun ke bawah seperti di HP). Dekorasi
 * gradien/blob lama dihapus — bahasa visualnya template, bukan produk; satu
 * aksen hanya dipakai pada kata `highlight` dan garis tipis di bawah panel.
 */
const PageHeader = forwardRef<HTMLDivElement, PageHeaderProps>(
  ({ className, eyebrow, title, highlight, desc, actions, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          'panel relative mb-6 overflow-hidden p-5 sm:mb-8 sm:p-6 lg:p-7',
          'sm:flex sm:items-start sm:justify-between sm:gap-6',
          className,
        )}
        {...props}
      >
        <div className="relative min-w-0">
          {eyebrow && (
            <div className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-primary/85">
              <Sparkles className="h-3 w-3" aria-hidden />
              {eyebrow}
            </div>
          )}
          <h1 className="font-display text-[23px] font-black leading-[1.12] tracking-tight text-foreground sm:text-[26px] lg:text-[30px] lg:leading-[1.08] lg:tracking-[-0.03em]">
            {title}
            {highlight && <span className="ml-2 text-primary">{highlight}</span>}
          </h1>
          {desc && (
            <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-muted-foreground md:text-sm lg:max-w-3xl">
              {desc}
            </p>
          )}
        </div>

        {actions && (
          <div className="relative mt-4 flex shrink-0 flex-wrap items-center gap-2 sm:mt-1 sm:justify-end">
            {actions}
          </div>
        )}
      </div>
    )
  },
)

PageHeader.displayName = 'PageHeader'

interface PageContentProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * `narrow` = kolom baca/form terpusat (maks 1024px) untuk halaman yang
   * isinya form atau teks panjang; di monitor lebar halaman seperti itu
   * melebar penuh sampai 1600px dan sulit dibaca. Default tetap lebar penuh
   * untuk dashboard/tabel.
   */
  width?: 'default' | 'narrow'
}

const PageContent = forwardRef<HTMLDivElement, PageContentProps>(
  ({ className, width = 'default', ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn('space-y-6', width === 'narrow' && 'mx-auto w-full max-w-5xl', className)}
        {...props}
      />
    )
  }
)

PageContent.displayName = 'PageContent'

export { PageHeader, PageContent }
export type { PageHeaderProps, PageContentProps }
