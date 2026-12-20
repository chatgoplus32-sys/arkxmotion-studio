import { useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import {
  CATEGORY_LABELS,
  categoryGroups,
  cheapestModelValue,
  familyGroups,
  filterModels,
  presentModel,
  type ModelCategory,
  type ModelSort,
  type PickerModel,
} from './modelPicker'

export interface PickerModelOption extends PickerModel {
  /** Label harga siap tampil dari halaman (mis. "Rp1.500", "1 token"). */
  priceLabel: string
  /** Keterangan singkat opsional dari halaman (mis. "1-10 foto · 720p"). */
  detail?: string
}

interface Props {
  providerName: string
  models: PickerModelOption[]
  selectedValue: string
  onSelect: (value: string) => void
}

const PAGE_SIZE = 8

/**
 * Pemilih model ramah pemula: langkah "cara buat video" (kategori) →
 * kartu model besar yang mudah dipindai, dengan pencarian & urut termurah.
 * Value yang dipilih persis sama seperti dropdown lama.
 */
export default function ModelPicker({ providerName, models, selectedValue, onSelect }: Props) {
  // Halaman ini Image to Video: mulai dari "Dari Gambar" bila ada, supaya
  // pemula langsung melihat model foto→video, bukan daftar campur semua.
  const [category, setCategory] = useState<ModelCategory | 'semua'>(
    () => (categoryGroups(models).some((g) => g.category === 'gambar') ? 'gambar' : 'semua'),
  )
  const [family, setFamily] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<ModelSort>('rekomendasi')
  const [showAll, setShowAll] = useState(false)

  const groups = useMemo(() => categoryGroups(models), [models])
  const families = useMemo(() => familyGroups(models), [models])
  const cheapest = useMemo(() => cheapestModelValue(models), [models])
  const filtered = useMemo(
    () => filterModels(models, { category, search, sort, family: family || undefined }),
    [models, category, search, sort, family],
  )
  const visible = (() => {
    if (showAll || search) return filtered
    const head = filtered.slice(0, PAGE_SIZE)
    // Model yang sedang terpilih selalu ikut terlihat di daftar pendek.
    const sel = filtered.find((m) => m.value === selectedValue)
    if (sel && !head.some((m) => m.value === sel.value)) head[head.length - 1] = sel
    return head
  })()
  const selected = models.find((m) => m.value === selectedValue)
  const selectedPresentation = selected ? presentModel(selected) : null

  const pickCategory = (c: ModelCategory | 'semua') => {
    setCategory(c)
    setShowAll(false)
  }

  if (!models.length) {
    return (
      <p className="rounded-xl border border-border bg-background/40 px-3 py-3 text-sm text-muted-foreground">
        Belum ada model yang tersedia di {providerName}. Coba pilih layanan lain di langkah 1.
      </p>
    )
  }

  return (
    <div>
      {/* Langkah 2a: cara buat video */}
      {groups.length > 1 && (
        <div className="mb-3">
          <div className="mb-2 text-sm font-semibold">Mau buat video dari apa?</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Cara buat video">
            <button
              type="button"
              aria-pressed={category === 'semua'}
              onClick={() => pickCategory('semua')}
              className={`min-h-[48px] rounded-xl border-2 px-3.5 py-2 text-left transition ${
                category === 'semua'
                  ? 'border-primary bg-primary/10'
                  : 'border-border bg-card/30 hover:border-primary/40'
              }`}
            >
              <span className="block text-sm font-semibold">✨ Semua cara</span>
              <span className="block text-[11px] text-muted-foreground">{models.length} model</span>
            </button>
            {groups.map((g) => {
              const meta = CATEGORY_LABELS[g.category]
              const active = category === g.category
              return (
                <button
                  key={g.category}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pickCategory(g.category)}
                  className={`min-h-[48px] rounded-xl border-2 px-3.5 py-2 text-left transition ${
                    active
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-card/30 hover:border-primary/40'
                  }`}
                >
                  <span className="block text-sm font-semibold">{meta.icon} {meta.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{meta.hint} · {g.count} model</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Kelompok keluarga model (Seedance, Kling, WAN, …) */}
      {families.length > 1 && (
        <div className="mb-3">
          <div className="mb-2 text-sm font-semibold">Kelompok model</div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kelompok model">
            <button
              type="button"
              aria-pressed={!family}
              onClick={() => setFamily('')}
              className={`min-h-[40px] rounded-lg border px-2.5 text-xs font-semibold transition ${
                !family ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              Semua kelompok
            </button>
            {families.map((f) => (
              <button
                key={f.family}
                type="button"
                aria-pressed={family === f.family}
                onClick={() => setFamily(family === f.family ? '' : f.family)}
                className={`min-h-[40px] rounded-lg border px-2.5 text-xs font-semibold transition ${
                  family === f.family ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {f.family} ({f.count})
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Cari + urutkan */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari model, mis. Kling, Seedance, Veo…"
            aria-label="Cari model"
            className="min-h-[48px] w-full rounded-xl border border-border bg-background/60 py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/30"
          />
        </label>
        <div className="flex overflow-hidden rounded-xl border border-border" role="group" aria-label="Urutkan model">
          {([
            ['rekomendasi', 'Rekomendasi'],
            ['termurah', 'Termurah dulu'],
          ] as Array<[ModelSort, string]>).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={sort === value}
              onClick={() => setSort(value)}
              className={`min-h-[48px] px-3.5 text-sm font-medium transition ${
                sort === value ? 'bg-primary text-primary-foreground' : 'bg-card/30 text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Ringkasan terpilih */}
      {selected && selectedPresentation && (
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 text-sm" aria-live="polite">
          <Check className="h-4 w-4 shrink-0 text-primary" />
          <span className="text-muted-foreground">Model dipilih:</span>
          <b>{selectedPresentation.name}</b>
          <span className="text-muted-foreground">
            · {CATEGORY_LABELS[selectedPresentation.category].label} · {providerName} · {selected.priceLabel}
          </span>
        </div>
      )}

      {/* Kartu model */}
      {visible.length === 0 ? (
        <p className="rounded-xl border border-border bg-background/40 px-3 py-3 text-sm text-muted-foreground">
          Tidak ada model yang cocok. Coba kata pencarian lain atau pilih "Semua cara".
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2" role="radiogroup" aria-label={`Pilih model ${providerName}`}>
          {visible.map((m) => {
            const p = presentModel(m)
            const active = m.value === selectedValue
            return (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onSelect(m.value)}
                className={`min-h-[72px] rounded-2xl border-2 p-3.5 text-left transition ${
                  active
                    ? 'border-primary bg-primary/5 shadow-sm'
                    : 'border-border bg-card/30 hover:border-primary/40 hover:bg-card/60'
                }`}
              >
                <span className="flex items-start gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold leading-snug">{p.name}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {CATEGORY_LABELS[p.category].icon} {CATEGORY_LABELS[p.category].label} · {p.family}
                      {m.detail ? ` · ${m.detail}` : ''}
                    </span>
                  </span>
                  {active && (
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title="Sedang dipilih">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                  )}
                </span>
                <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">{m.priceLabel}</span>
                  {m.value === cheapest && (
                    <span className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">Termurah</span>
                  )}
                  {p.premium && (
                    <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">Premium</span>
                  )}
                  {p.badges.map((b) => (
                    <span key={b} className="rounded-full border border-border bg-background/50 px-2 py-0.5 text-[11px] text-muted-foreground">{b}</span>
                  ))}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {!showAll && !search && filtered.length > PAGE_SIZE && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-3 min-h-[48px] w-full rounded-xl border border-border bg-card/30 px-4 text-sm font-semibold transition hover:border-primary/40"
        >
          Tampilkan semua {filtered.length} model
        </button>
      )}
      {showAll && filtered.length > PAGE_SIZE && (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="mt-3 min-h-[48px] w-full rounded-xl border border-border bg-card/30 px-4 text-sm font-semibold transition hover:border-primary/40"
        >
          Tampilkan lebih sedikit
        </button>
      )}
    </div>
  )
}
