import { cn } from '@/lib/utils'

/**
 * Satu-satunya identitas brand di shell member.
 *
 * - `full`: gambar wordmark saja — di dalamnya sudah ada ikon "A",
 *   tulisan ARKXMOTION, dan STUDIO kecil. JANGAN ditambah ikon/teks
 *   brand lain di sebelahnya (itu yang membuat logo terlihat ganda).
 * - `mark`: ikon "A" saja, untuk ruang sempit (sidebar mini).
 */
export function BrandLogo({
  variant = 'full',
  className,
}: {
  variant?: 'full' | 'mark'
  className?: string
}) {
  if (variant === 'mark') {
    return (
      <img
        src="/favicon-64.png"
        alt="ARKXMotion Studio"
        width={64}
        height={64}
        className={cn('h-8 w-8 shrink-0 object-contain', className)}
      />
    )
  }
  return (
    <img
      src="/landing/arkx-logo-brand.webp"
      alt="ARKXMotion Studio"
      width={640}
      height={214}
      className={cn('h-9 w-auto shrink-0 object-contain', className)}
    />
  )
}
