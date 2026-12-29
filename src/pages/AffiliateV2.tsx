// ─── Affiliate Automation V2: UI tiga langkah (Fase 1 Paket 8) ───────────
// Halaman terpisah total dari AffiliateAutomation lama, hanya tampil di
// balik AFFILIATE_V2_ENABLED (registrasi di App.tsx/navMenu/CommandPalette).
// Campaign nyata dibuat lewat endpoint Fase 2 Paket 1 saat ringkasan
// dikonfirmasi atau produk lama diimpor, lalu pilihan gaya/mode/karakter
// langkah 2 disimpan ke campaign itu. Generate belum dibuka: tidak ada
// tombol yang berpura-pura bekerja.
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  BadgeCheck,
  Clapperboard,
  Hand,
  Lock,
  Megaphone,
  Package,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react'
import { PageContent, PageHeader } from '@/components/layout'
import { Badge, Button, Checkbox, EmptyState, Input, Label, OptionCard, Section, Select, Textarea } from '@/components/ui'
import { useAuthStore } from '@/stores/authStore'
import { AFFILIATE_V2_STYLE_FLAGS } from '@/lib/featureFlags'
import {
  AFFILIATE_V2_BATCH_SIZES,
  AFFILIATE_V2_GENERATE_OPEN,
  KARTU_MODE_V2,
  LABEL_KATEGORI_V2,
  LABEL_PLATFORM_V2,
  AffiliateV2ApiError,
  ambilStatusV2,
  ambilTruthSheetV2,
  barisRingkasanTruthSheetV2,
  buatCampaignV2,
  buatTruthSheetV2,
  contohHookV2,
  detectAffiliateV2Category,
  detectAffiliateV2Platform,
  gayaDitawarkanV2,
  hargaPerluKonfirmasiUlangV2,
  imporTruthSheetV2,
  konfirmasiHargaV2,
  konfirmasiTruthSheetV2,
  labelHargaPerVideoV2,
  labelHargaV2,
  langkahTerbukaV2,
  modeMintaFotoWajahV2,
  pratinjauNaskahV2,
  pratinjauRencanaV2,
  ringkasanHasilV2,
  ubahCampaignV2,
  ubahTruthSheetV2,
  validasiProdukV2,
  validasiSuntinganNaskahV2,
  type AffiliateV2BatchSize,
  type AffiliateV2Category,
  type AffiliateV2Platform,
  type AffiliateV2Style,
  type AffiliateV2TruthSheet,
  type AffiliateV2TruthSheetInput,
  type AffiliateV2ValidationError,
  type AffiliateV2VisibleMode,
} from '@/lib/affiliateV2'

const IKON_MODE = { user: User, hand: Hand, package: Package } as const

function daftarDariTeks(teks: string): string[] {
  return teks.split('\n').map((s) => s.trim()).filter(Boolean)
}

export default function AffiliateV2Page() {
  const token = useAuthStore((s) => s.token)
  const [params, setParams] = useSearchParams()
  const campaignIdParam = Number(params.get('campaign_id') || '')
  const [campaignId, setCampaignId] = useState<number | null>(
    Number.isInteger(campaignIdParam) && campaignIdParam > 0 ? campaignIdParam : null,
  )

  // Langkah 1 — Produk
  const [campaignUrl, setCampaignUrl] = useState('')
  const [platform, setPlatform] = useState<AffiliateV2Platform | ''>('')
  const [platformManual, setPlatformManual] = useState(false)
  const [productName, setProductName] = useState('')
  const [shortName, setShortName] = useState('')
  const [category, setCategory] = useState<AffiliateV2Category>('lainnya')
  const [categoryManual, setCategoryManual] = useState(false)
  const [photoUrls, setPhotoUrls] = useState(['', '', ''])
  const [variantsText, setVariantsText] = useState('')
  const [selectedVariant, setSelectedVariant] = useState('')
  const [featuresText, setFeaturesText] = useState('')
  const [claimsText, setClaimsText] = useState('')
  const [priceText, setPriceText] = useState('')
  const [promoText, setPromoText] = useState('')
  const [targetAudience, setTargetAudience] = useState('')
  const [photoRights, setPhotoRights] = useState(false)
  const [usedProduct, setUsedProduct] = useState(false)
  const [priceConfirmed, setPriceConfirmed] = useState(false)
  const [importProductId, setImportProductId] = useState('')
  const [sheet, setSheet] = useState<AffiliateV2TruthSheet | null>(null)
  const [ringkasanDikonfirmasi, setRingkasanDikonfirmasi] = useState(false)
  const [tersimpanDiServer, setTersimpanDiServer] = useState(false)
  const [galatField, setGalatField] = useState<AffiliateV2ValidationError[]>([])
  const [pesan, setPesan] = useState('')
  const [sibuk, setSibuk] = useState(false)
  const [styleFlags, setStyleFlags] = useState<Record<AffiliateV2Style, boolean>>({ ...AFFILIATE_V2_STYLE_FLAGS })

  // Langkah 2 — Karakter dan gaya
  const [mode, setMode] = useState<AffiliateV2VisibleMode>('face_product')
  const [facePhotoUrl, setFacePhotoUrl] = useState('')
  const [karakterGender, setKarakterGender] = useState('perempuan')
  const [karakterUsia, setKarakterUsia] = useState('25-34')
  const [karakterPakaian, setKarakterPakaian] = useState('kasual rapi')
  const [style, setStyle] = useState<AffiliateV2Style | ''>('')
  const [batchSize, setBatchSize] = useState<AffiliateV2BatchSize>(10)
  const [cekNaskah, setCekNaskah] = useState(false)
  const [suntingan, setSuntingan] = useState<Record<number, string>>({})

  const platformTerdeteksi = useMemo(() => detectAffiliateV2Platform(campaignUrl), [campaignUrl])
  const platformEfektif: AffiliateV2Platform | '' = platformManual ? platform : platformTerdeteksi ?? platform

  useEffect(() => {
    if (!categoryManual && productName.trim()) setCategory(detectAffiliateV2Category(productName))
  }, [productName, categoryManual])

  useEffect(() => {
    if (!token) return
    ambilStatusV2(token)
      .then((status) => setStyleFlags(status.styles))
      .catch(() => {
        // Flag mati / belum dibuka: halaman ini memang tidak tampil ke member;
        // flag gaya lokal yang mati tetap jadi acuan tampilan.
      })
  }, [token])

  useEffect(() => {
    if (!token || !campaignId) return
    ambilTruthSheetV2(token, campaignId)
      .then((termuat) => {
        setSheet(termuat)
        setCampaignUrl(termuat.campaign_url)
        setPlatform(termuat.platform)
        setPlatformManual(true)
        setProductName(termuat.product_name)
        setShortName(termuat.short_name)
        setCategory(termuat.category)
        setCategoryManual(true)
        setPhotoUrls([termuat.photo_urls[0] ?? '', termuat.photo_urls[1] ?? '', termuat.photo_urls[2] ?? ''])
        setVariantsText(termuat.variants.join(', '))
        setSelectedVariant(termuat.selected_variant)
        setFeaturesText(termuat.visible_features.join('\n'))
        setClaimsText(termuat.user_claims.join('\n'))
        setPriceText(termuat.price_text)
        setPromoText(termuat.promo_text)
        setTargetAudience(termuat.target_audience)
        setPhotoRights(termuat.photo_rights_confirmed)
        setUsedProduct(termuat.user_used_product)
        setRingkasanDikonfirmasi(termuat.status !== 'draft')
        setTersimpanDiServer(true)
      })
      .catch(() => setPesan('Truth sheet campaign ini belum ada; isi formulir untuk membuat draf.'))
  }, [token, campaignId])

  const inputProduk: AffiliateV2TruthSheetInput = useMemo(
    () => ({
      campaign_id: campaignId ?? undefined,
      product_name: productName,
      short_name: shortName,
      category,
      platform: platformEfektif || undefined,
      campaign_url: campaignUrl,
      variants: variantsText.split(',').map((s) => s.trim()).filter(Boolean),
      selected_variant: selectedVariant,
      visible_features: daftarDariTeks(featuresText),
      user_claims: daftarDariTeks(claimsText),
      price_text: priceText,
      promo_text: promoText,
      target_audience: targetAudience,
      photo_rights_confirmed: photoRights,
      user_used_product: usedProduct,
      photo_urls: photoUrls.map((u) => u.trim()).filter(Boolean),
    }),
    [campaignId, productName, shortName, category, platformEfektif, campaignUrl, variantsText, selectedVariant, featuresText, claimsText, priceText, promoText, targetAudience, photoRights, usedProduct, photoUrls],
  )

  const galatPerField = useMemo(() => {
    const peta = new Map<string, string>()
    for (const galat of galatField) if (!peta.has(galat.field)) peta.set(galat.field, galat.message)
    return peta
  }, [galatField])

  const adaHarga = Boolean(priceText.trim() || promoText.trim())
  const gerbang = langkahTerbukaV2({
    ringkasanDikonfirmasi,
    gayaDipilih: Boolean(style),
    jumlahDipilih: Boolean(batchSize),
  })
  const gayaTampil = useMemo(() => gayaDitawarkanV2(category, mode, styleFlags), [category, mode, styleFlags])

  const rencana = useMemo(() => {
    if (!gerbang.langkah2 || !style || !platformEfektif) return null
    return pratinjauRencanaV2({ style, category, platform: platformEfektif, mode, batchSize })
  }, [gerbang.langkah2, style, platformEfektif, category, mode, batchSize])

  const truthUntukNaskah = useMemo(
    () => ({
      status: 'confirmed' as const,
      product_name: productName,
      short_name: shortName,
      category,
      platform: (platformEfektif || 'tiktok') as AffiliateV2Platform,
      visible_features: daftarDariTeks(featuresText),
      user_claims: daftarDariTeks(claimsText),
      forbidden_claims: sheet?.forbidden_claims ?? [],
      price_text: priceText,
      promo_text: promoText,
      price_confirmed_at: sheet?.price_confirmed_at ?? (priceConfirmed ? new Date().toISOString() : null),
      user_used_product: usedProduct,
      selected_variant: selectedVariant,
    }),
    [productName, shortName, category, platformEfektif, featuresText, claimsText, sheet, priceText, promoText, priceConfirmed, usedProduct, selectedVariant],
  )

  const naskahPratinjau = useMemo(() => {
    if (!cekNaskah || !rencana?.ok || !style) return []
    return pratinjauNaskahV2({ truthSheet: truthUntukNaskah, style, mode, cards: rencana.cards })
  }, [cekNaskah, rencana, style, mode, truthUntukNaskah])

  const suntinganTidakSah = naskahPratinjau.some((naskah, index) => {
    const dialog = suntingan[index] ?? naskah.dialog
    return dialog !== naskah.dialog && !validasiSuntinganNaskahV2(dialog, truthUntukNaskah).bisaSubmit
  })

  // Campaign nyata dibuat sekali lalu campaign_id-nya mengalir ke truth
  // sheet dan pilihan langkah 2. Gaya awal adalah gaya pertama urutan rilis
  // sebagai draf; pilihan user di langkah 2 menimpanya lewat PATCH.
  async function pastikanCampaign(): Promise<number | null> {
    if (campaignId) return campaignId
    if (!token || !platformEfektif) return null
    const campaign = await buatCampaignV2(token, {
      name: productName,
      platform: platformEfektif,
      style_key: style || 'review_kamera',
      visible_mode: mode,
      character_source: facePhotoUrl.trim() ? 'face_photo' : 'ai_default',
      character_image_url: facePhotoUrl.trim(),
    })
    setCampaignId(campaign.id)
    setParams({ campaign_id: String(campaign.id) }, { replace: true })
    return campaign.id
  }

  async function simpanPilihanCampaign(pilihan: {
    style_key?: AffiliateV2Style
    visible_mode?: AffiliateV2VisibleMode
  }) {
    if (!token || !campaignId) return
    try {
      await ubahCampaignV2(token, campaignId, {
        ...pilihan,
        character_source: facePhotoUrl.trim() ? 'face_photo' : 'ai_default',
        character_image_url: facePhotoUrl.trim(),
      })
    } catch (err) {
      setPesan(err instanceof AffiliateV2ApiError ? err.message : 'Pilihan gaya belum tersimpan ke campaign.')
    }
  }

  async function konfirmasiRingkasan() {
    const galat = validasiProdukV2(inputProduk, true)
    if (adaHarga && !priceConfirmed) {
      galat.push({ field: 'price_promo_confirmed', code: 'required', message: 'Harga/promo ini benar dan masih berlaku wajib dicentang.' })
    }
    setGalatField(galat)
    if (galat.length > 0) {
      setPesan('Periksa isian yang ditandai, lalu konfirmasi lagi.')
      return
    }
    if (!token) {
      setRingkasanDikonfirmasi(true)
      setTersimpanDiServer(false)
      setPesan('Ringkasan terkonfirmasi sebagai pratinjau lokal karena belum masuk akun; belum ada data yang tersimpan dan saldo tidak terpakai.')
      return
    }
    setSibuk(true)
    try {
      const idCampaign = await pastikanCampaign()
      if (!idCampaign) throw new Error('platform belum dipilih')
      const isian = { ...inputProduk, campaign_id: idCampaign }
      const draf = sheet ? await ubahTruthSheetV2(token, idCampaign, isian) : await buatTruthSheetV2(token, isian)
      const terkonfirmasi = await konfirmasiTruthSheetV2(token, idCampaign, {
        photo_rights_confirmed: photoRights,
        price_promo_confirmed: priceConfirmed,
        user_used_product: usedProduct,
      })
      setSheet(terkonfirmasi ?? draf)
      setRingkasanDikonfirmasi(true)
      setTersimpanDiServer(true)
      setPesan('Ringkasan fakta produk terkonfirmasi dan tersimpan.')
    } catch (err) {
      if (err instanceof AffiliateV2ApiError) {
        setGalatField(err.fields)
        setPesan(err.message)
      } else {
        setPesan('Gagal menyimpan ringkasan. Coba lagi.')
      }
    } finally {
      setSibuk(false)
    }
  }

  async function imporProdukLama() {
    const id = Number(importProductId)
    if (!token || !Number.isInteger(id) || id <= 0 || !platformEfektif) {
      setPesan('Impor butuh platform terpilih; produk lama masuk sebagai draf belum terkonfirmasi.')
      return
    }
    setSibuk(true)
    try {
      const idCampaign = await pastikanCampaign()
      if (!idCampaign) throw new Error('platform belum dipilih')
      const draf = await imporTruthSheetV2(token, idCampaign, id, platformEfektif)
      setSheet(draf)
      setProductName(draf.product_name)
      setCategory(draf.category)
      setCategoryManual(true)
      setPhotoUrls([draf.photo_urls[0] ?? '', draf.photo_urls[1] ?? '', draf.photo_urls[2] ?? ''])
      setRingkasanDikonfirmasi(false)
      setPesan('Produk lama terimpor sebagai draf belum terkonfirmasi. Periksa ringkasannya sebelum lanjut.')
    } catch (err) {
      setPesan(err instanceof AffiliateV2ApiError ? err.message : 'Impor produk lama gagal.')
    } finally {
      setSibuk(false)
    }
  }

  const barisRingkasan = barisRingkasanTruthSheetV2(inputProduk, sheet?.field_sources ?? {})
  const hargaKedaluwarsa = sheet ? hargaPerluKonfirmasiUlangV2(sheet) : false

  return (
    <PageContent>
      <PageHeader
        eyebrow="ARKX STUDIO"
        title="Video Produk"
        highlight="Massal V2"
        desc="Buat 5, 10, atau 15 video produk 15 detik untuk TikTok atau Shopee dalam tiga langkah. Satu campaign untuk satu platform; untuk keduanya, buat dua campaign terpisah."
      />

      {pesan && (
        <div className="mb-4 rounded-xl border border-border bg-card/60 p-3 text-sm" role="status">
          {pesan}
        </div>
      )}

      {/* Langkah 1 — Produk */}
      <Section title="1. Produk" sub="Fakta produk yang boleh disebut di video. Link campaign disimpan apa adanya, tidak diambil isinya sebagai fakta." icon={<Package className="h-4 w-4" />}>
        <div className="grid gap-4">
          <div>
            <Label htmlFor="v2-link">Link campaign</Label>
            <Input id="v2-link" value={campaignUrl} onChange={(e) => { setCampaignUrl(e.target.value); setPlatformManual(false) }} placeholder="https://vt.tiktok.com/... atau https://shopee.co.id/..." error={galatPerField.has('campaign_url')} />
            {galatPerField.get('campaign_url') && <p className="mt-1 text-xs text-destructive">{galatPerField.get('campaign_url')}</p>}
            {platformTerdeteksi && !platformManual && (
              <p className="mt-1 text-xs text-muted-foreground">Platform terdeteksi: {LABEL_PLATFORM_V2[platformTerdeteksi]}. Ganti di bawah bila keliru.</p>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {(Object.keys(LABEL_PLATFORM_V2) as AffiliateV2Platform[]).map((p) => (
              <OptionCard
                key={p}
                title={LABEL_PLATFORM_V2[p]}
                description={p === 'tiktok' ? 'CTA menyebut keranjang kuning.' : 'CTA menyebut keranjang oranye.'}
                selected={platformEfektif === p}
                onClick={() => { setPlatform(p); setPlatformManual(true) }}
              />
            ))}
          </div>
          {galatPerField.get('platform') && <p className="text-xs text-destructive">{galatPerField.get('platform')}</p>}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="v2-nama">Nama produk *</Label>
              <Input id="v2-nama" value={productName} onChange={(e) => setProductName(e.target.value)} placeholder="Nama produk persis seperti di toko" error={galatPerField.has('product_name')} />
              {galatPerField.get('product_name') && <p className="mt-1 text-xs text-destructive">{galatPerField.get('product_name')}</p>}
            </div>
            <div>
              <Label htmlFor="v2-pendek">Sebutan pendek (opsional)</Label>
              <Input id="v2-pendek" value={shortName} onChange={(e) => setShortName(e.target.value)} placeholder="Untuk nama produk yang panjang" />
            </div>
            <div>
              <Label htmlFor="v2-kategori">Kategori</Label>
              <Select
                id="v2-kategori"
                value={category}
                onChange={(e) => { setCategory(e.target.value as AffiliateV2Category); setCategoryManual(true) }}
                options={(Object.keys(LABEL_KATEGORI_V2) as AffiliateV2Category[]).map((c) => ({ value: c, label: LABEL_KATEGORI_V2[c] }))}
              />
              {!categoryManual && productName.trim() && <p className="mt-1 text-xs text-muted-foreground">Kategori usulan sistem dari nama produk; koreksi bila keliru.</p>}
            </div>
            <div>
              <Label htmlFor="v2-target">Target pembeli (opsional)</Label>
              <Input id="v2-target" value={targetAudience} onChange={(e) => setTargetAudience(e.target.value)} placeholder="Mis. pekerja kantoran" />
            </div>
          </div>

          <div>
            <Label>Foto produk (1–3 link foto, foto pertama referensi utama) *</Label>
            <div className="grid gap-2">
              {photoUrls.map((url, index) => (
                <Input
                  key={index}
                  value={url}
                  onChange={(e) => setPhotoUrls(photoUrls.map((u, i) => (i === index ? e.target.value : u)))}
                  placeholder={`Link foto produk ${index + 1}${index === 0 ? ' (utama)' : ' (opsional)'}`}
                  error={galatPerField.has('photo_urls')}
                />
              ))}
            </div>
            {galatPerField.get('photo_urls') && <p className="mt-1 text-xs text-destructive">{galatPerField.get('photo_urls')}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="v2-varian">Varian (pisahkan koma, opsional)</Label>
              <Input id="v2-varian" value={variantsText} onChange={(e) => setVariantsText(e.target.value)} placeholder="Hitam, Putih, Biru" />
            </div>
            <div>
              <Label htmlFor="v2-varian-terpilih">Varian yang tampil di video</Label>
              <Input id="v2-varian-terpilih" value={selectedVariant} onChange={(e) => setSelectedVariant(e.target.value)} placeholder="Satu varian terpilih" error={galatPerField.has('selected_variant')} />
              {galatPerField.get('selected_variant') && <p className="mt-1 text-xs text-destructive">{galatPerField.get('selected_variant')}</p>}
            </div>
            <div>
              <Label htmlFor="v2-harga">Harga (opsional)</Label>
              <Input id="v2-harga" value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder="Mis. Rp49 ribu" />
            </div>
            <div>
              <Label htmlFor="v2-promo">Promo (opsional)</Label>
              <Input id="v2-promo" value={promoText} onChange={(e) => setPromoText(e.target.value)} placeholder="Hanya promo yang benar-benar berlaku" />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="v2-keunggulan">Keunggulan yang terlihat (satu per baris, opsional)</Label>
              <Textarea id="v2-keunggulan" value={featuresText} onChange={(e) => setFeaturesText(e.target.value)} placeholder={'warnanya netral\nkancingnya rapi'} rows={3} />
            </div>
            <div>
              <Label htmlFor="v2-klaim">Klaim dari kamu (satu per baris, opsional)</Label>
              <Textarea id="v2-klaim" value={claimsText} onChange={(e) => setClaimsText(e.target.value)} placeholder="Hanya klaim yang bisa kamu buktikan" rows={3} />
            </div>
          </div>

          {campaignId && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-48 flex-1">
                <Label htmlFor="v2-impor">Impor produk lama (ID produk)</Label>
                <Input id="v2-impor" value={importProductId} onChange={(e) => setImportProductId(e.target.value)} placeholder="ID produk affiliate lama" inputMode="numeric" />
              </div>
              <Button variant="outline" onClick={imporProdukLama} loading={sibuk}>Impor sebagai draf</Button>
            </div>
          )}

          <div className="rounded-xl border border-border p-4">
            <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <ShieldCheck className="h-4 w-4 text-primary" /> Ringkasan fakta yang boleh diklaim
            </h4>
            {barisRingkasan.length === 0 ? (
              <p className="text-sm text-muted-foreground">Isi produk dulu; ringkasan fakta akan tampil di sini sebelum kamu lanjut.</p>
            ) : (
              <ul className="grid gap-1.5 text-sm">
                {barisRingkasan.map((baris, index) => (
                  <li key={index} className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">{baris.label}:</span>
                    <span className="font-medium">{baris.nilai}</span>
                    {baris.usulanSistem && <Badge variant="secondary">usulan sistem, belum terkonfirmasi</Badge>}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 grid gap-2">
              <Checkbox id="v2-hak-foto" label="Saya berhak memakai foto produk ini untuk video promosi." checked={photoRights} onChange={(e) => setPhotoRights(e.target.checked)} />
              {galatPerField.get('photo_rights_confirmed') && <p className="text-xs text-destructive">{galatPerField.get('photo_rights_confirmed')}</p>}
              <Checkbox id="v2-sudah-pakai" label="Saya sudah memakai produk ini sendiri." checked={usedProduct} onChange={(e) => setUsedProduct(e.target.checked)} />
              {adaHarga && (
                <>
                  <Checkbox id="v2-harga-benar" label="Harga/promo di atas benar dan masih berlaku." checked={priceConfirmed} onChange={(e) => setPriceConfirmed(e.target.checked)} />
                  {galatPerField.get('price_promo_confirmed') && <p className="text-xs text-destructive">{galatPerField.get('price_promo_confirmed')}</p>}
                </>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button onClick={konfirmasiRingkasan} loading={sibuk}>
                <BadgeCheck className="h-4 w-4" /> Konfirmasi ringkasan
              </Button>
              {ringkasanDikonfirmasi && (
                <span className="text-xs text-muted-foreground">
                  {tersimpanDiServer ? 'Terkonfirmasi dan tersimpan di server.' : 'Terkonfirmasi sebagai pratinjau lokal, belum tersimpan.'}
                </span>
              )}
            </div>
          </div>
        </div>
      </Section>

      {/* Langkah 2 — Karakter dan gaya */}
      <Section
        title="2. Karakter dan gaya"
        sub={gerbang.langkah2 ? 'Pilih tampilan, gaya, dan jumlah video.' : 'Terkunci sampai ringkasan fakta di langkah 1 dikonfirmasi.'}
        icon={gerbang.langkah2 ? <Sparkles className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
        className="mt-4"
      >
        {!gerbang.langkah2 ? (
          <EmptyState icon={<Lock className="h-8 w-8" />} title="Langkah 2 masih terkunci" description="Konfirmasi ringkasan fakta produk di langkah 1 dulu, supaya naskah hanya menyebut fakta yang kamu setujui." />
        ) : (
          <div className="grid gap-5">
            <div>
              <Label>Tampilan video</Label>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {KARTU_MODE_V2.map((kartu) => {
                  const Ikon = IKON_MODE[kartu.icon]
                  return (
                    <OptionCard
                      key={kartu.mode}
                      title={kartu.label}
                      description={kartu.description}
                      icon={<Ikon className="h-5 w-5" />}
                      selected={mode === kartu.mode}
                      onClick={() => { setMode(kartu.mode); setStyle('') }}
                    />
                  )
                })}
              </div>
            </div>

            {modeMintaFotoWajahV2(mode) ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="v2-foto-wajah">Link foto wajah (opsional)</Label>
                  <Input id="v2-foto-wajah" value={facePhotoUrl} onChange={(e) => setFacePhotoUrl(e.target.value)} placeholder="Kosong berarti karakter AI terkunci" />
                  <p className="mt-1 text-xs text-muted-foreground">Kosong berarti karakter AI yang sama dipakai di semua video campaign ini.</p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <Label htmlFor="v2-gender">Karakter AI</Label>
                    <Select id="v2-gender" value={karakterGender} onChange={(e) => setKarakterGender(e.target.value)} options={[{ value: 'perempuan', label: 'Perempuan' }, { value: 'laki-laki', label: 'Laki-laki' }]} />
                  </div>
                  <div>
                    <Label htmlFor="v2-usia">Usia</Label>
                    <Select id="v2-usia" value={karakterUsia} onChange={(e) => setKarakterUsia(e.target.value)} options={['18-24', '25-34', '35-44', '45+'].map((u) => ({ value: u, label: u }))} />
                  </div>
                  <div>
                    <Label htmlFor="v2-pakaian">Pakaian</Label>
                    <Select id="v2-pakaian" value={karakterPakaian} onChange={(e) => setKarakterPakaian(e.target.value)} options={['kasual rapi', 'formal', 'sporty', 'rumahan'].map((u) => ({ value: u, label: u }))} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  Pratinjau karakter ({karakterGender}, {karakterUsia}, {karakterPakaian}) ditampilkan untuk persetujuanmu sebelum batch berjalan, bersama dibukanya generate di fase eksekusi.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Mode ini tidak menampilkan wajah, jadi foto wajah tidak diminta. Narasi memakai voice-over.</p>
            )}

            <div>
              <Label>Gaya konten</Label>
              {gayaTampil.length === 0 ? (
                <EmptyState
                  icon={<Megaphone className="h-8 w-8" />}
                  title="Belum ada gaya yang dibuka"
                  description="Gaya tampil hanya bila flag rilisnya menyala dan bank latarnya cukup untuk kategori produkmu. Saat ini belum ada gaya yang dibuka."
                />
              ) : (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {gayaTampil.map((card) => (
                    <OptionCard
                      key={card.key}
                      title={card.label}
                      description={`${card.description} Contoh pembuka: “${contohHookV2(card)}”`}
                      selected={style === card.key}
                      onClick={() => { setStyle(card.key); void simpanPilihanCampaign({ style_key: card.key, visible_mode: mode }) }}
                    />
                  ))}
                </div>
              )}
            </div>

            <div>
              <Label>Jumlah video</Label>
              <p className="mt-0.5 text-xs text-muted-foreground">{labelHargaPerVideoV2()}</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {AFFILIATE_V2_BATCH_SIZES.map((jumlah) => (
                  <OptionCard
                    key={jumlah}
                    title={`${jumlah} video`}
                    description={`Total: ${labelHargaV2(jumlah)}`}
                    selected={batchSize === jumlah}
                    onClick={() => setBatchSize(jumlah)}
                  />
                ))}
              </div>
            </div>

            {rencana && (
              <div className="rounded-xl border border-border p-3 text-sm" role="status">
                <span className="font-medium">Rencana angle (pratinjau):</span> {rencana.ringkasan}
                {rencana.alasan && <p className="mt-1 text-destructive">{rencana.alasan}</p>}
              </div>
            )}

            <div>
              <Checkbox id="v2-cek-naskah" label="Cek naskah sebelum generate (lihat dan sunting dialog per video)" checked={cekNaskah} onChange={(e) => setCekNaskah(e.target.checked)} />
              {cekNaskah && naskahPratinjau.length === 0 && (
                <p className="mt-2 text-sm text-muted-foreground">Pilih gaya dulu; naskah pratinjau per video akan tampil di sini.</p>
              )}
              {cekNaskah && naskahPratinjau.length > 0 && (
                <div className="mt-3 grid gap-3">
                  {naskahPratinjau.map((naskah, index) => {
                    const dialog = suntingan[index] ?? naskah.dialog
                    const hasil = dialog === naskah.dialog ? null : validasiSuntinganNaskahV2(dialog, truthUntukNaskah)
                    return (
                      <div key={index} className="rounded-xl border border-border p-3">
                        <Label htmlFor={`v2-naskah-${index}`}>Video {index + 1}</Label>
                        <Textarea
                          id={`v2-naskah-${index}`}
                          value={dialog}
                          rows={2}
                          onChange={(e) => setSuntingan({ ...suntingan, [index]: e.target.value })}
                        />
                        {hasil && !hasil.bisaSubmit && (
                          <ul className="mt-1 grid gap-0.5 text-xs text-destructive">
                            {hasil.kegagalan.map((gagal, i) => <li key={i}>{gagal.message}</li>)}
                          </ul>
                        )}
                        <p className="mt-2 text-xs text-muted-foreground">Caption: {naskah.caption} {naskah.hashtags.join(' ')}</p>
                      </div>
                    )
                  })}
                  <p className="text-xs text-muted-foreground">CTA di akhir dialog berasal dari bank platform dan tidak bisa diganti kalimat bebas. Suntingan yang melanggar tidak bisa disubmit.</p>
                </div>
              )}
            </div>
          </div>
        )}
      </Section>

      {/* Langkah 3 — Generate dan hasil */}
      <Section
        title="3. Generate dan hasil"
        sub={gerbang.langkah3 ? 'Periksa biaya dan janji kualitas sebelum generate.' : 'Terkunci sampai langkah 1 dan 2 selesai.'}
        icon={gerbang.langkah3 ? <Clapperboard className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
        className="mt-4"
      >
        {!gerbang.langkah3 ? (
          <EmptyState icon={<Lock className="h-8 w-8" />} title="Langkah 3 masih terkunci" description="Selesaikan konfirmasi produk, pilihan gaya, dan jumlah video dulu." />
        ) : (
          <div className="grid gap-4">
            <div className="rounded-xl border border-border p-4 text-sm">
              <p><span className="text-muted-foreground">Jumlah video:</span> <span className="font-medium">{batchSize} video, 15 detik per video</span></p>
              <p className="mt-1"><span className="text-muted-foreground">Total biaya:</span> <span className="font-medium">{labelHargaV2(batchSize)}</span></p>
              <p className="mt-2 text-muted-foreground">
                Saldo ditagih di muka saat generate dibuka. Video pertama menjadi pilot dan harus lolos pemeriksaan kualitas sebelum sisa batch berjalan.
                Video cacat tidak dikirim sebagai selesai: diperbaiki otomatis sampai batas percobaan, atau gagal dengan saldo kembali.
              </p>
            </div>

            {hargaKedaluwarsa && sheet && (
              <div className="rounded-xl border border-border p-4 text-sm">
                <p className="font-medium">Konfirmasi harga/promo sudah kedaluwarsa.</p>
                <p className="mt-1 text-muted-foreground">Konfirmasi ulang sebelum generate berikutnya, tanpa mengulang seluruh ringkasan.</p>
                <Button
                  className="mt-3"
                  variant="outline"
                  loading={sibuk}
                  onClick={async () => {
                    if (!token || !campaignId) return
                    setSibuk(true)
                    try {
                      setSheet(await konfirmasiHargaV2(token, campaignId, { price_promo_confirmed: true }))
                      setPesan('Harga/promo terkonfirmasi ulang.')
                    } catch (err) {
                      setPesan(err instanceof AffiliateV2ApiError ? err.message : 'Konfirmasi ulang harga gagal.')
                    } finally {
                      setSibuk(false)
                    }
                  }}
                >
                  Harga/promo masih berlaku
                </Button>
              </div>
            )}

            <div>
              <Button disabled={!AFFILIATE_V2_GENERATE_OPEN || suntinganTidakSah} aria-disabled={!AFFILIATE_V2_GENERATE_OPEN}>
                {AFFILIATE_V2_GENERATE_OPEN ? `Generate ${batchSize} video` : 'Generate belum dibuka'}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                {suntinganTidakSah
                  ? 'Ada suntingan naskah yang melanggar validator; perbaiki dulu di langkah 2.'
                  : 'Generate dibuka di fase eksekusi sesudah bukti live bertahap. Belum ada saldo yang ditagih dari halaman ini.'}
              </p>
            </div>

            <div>
              <h4 className="mb-2 text-sm font-semibold">Hasil per video</h4>
              <EmptyState
                icon={<Clapperboard className="h-8 w-8" />}
                title={ringkasanHasilV2([])}
                description="Sesudah generate dibuka, tiap video tampil di sini dengan status jujur: antre, generate, pemeriksaan kualitas, perbaikan otomatis, selesai, atau gagal dan saldo kembali. Hasil selesai bisa dipratinjau, diunduh, dan caption-nya disalin."
              />
            </div>
          </div>
        )}
      </Section>
    </PageContent>
  )
}
