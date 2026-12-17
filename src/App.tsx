import { useEffect, useMemo, useState } from 'react'
import {
  Activity, AlertCircle, ArrowDownToLine, BarChart3,
  ChevronDown, CircleHelp, Database, FileText, Filter, Globe2, MapPin,
  HeartPulse, LayoutDashboard, Map as MapIcon, Menu, Search, ShieldCheck,
  SlidersHorizontal, Stethoscope, Syringe, TrendingUp, Accessibility, X, RotateCcw
} from 'lucide-react'
import { supabase, isSupabaseConfigured } from './lib/supabase'
import brazil from '@svg-maps/brazil'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

type Disease = { id: string; slug: string; name: string; description: string | null }
type GeographicArea = { ibge_code: string; name: string; state_uf: string | null; area_type: string }; type RecordRow = { id: number; disease_id: string; geographic_area_id: string; reference_year: number; reference_period: string | null; metric: string; value: number; data_status: string; updated_at_source: string | null; geographic_areas: GeographicArea | GeographicArea[] | null }; const getArea = (row: RecordRow) => Array.isArray(row.geographic_areas) ? row.geographic_areas[0] : row.geographic_areas

const diseaseIcons = [Activity, Activity, Activity, HeartPulse, Syringe, Activity, Stethoscope, Stethoscope, Activity]
const years = Array.from({ length: 17 }, (_, i) => String(2010 + i))
const ufToIbge: Record<string, string> = { AC:'12', AL:'27', AP:'16', AM:'13', BA:'29', CE:'23', DF:'53', ES:'32', GO:'52', MA:'21', MT:'51', MS:'50', MG:'31', PA:'15', PB:'25', PR:'41', PE:'26', PI:'22', RJ:'33', RN:'24', RS:'43', RO:'11', RR:'14', SC:'42', SP:'35', SE:'28', TO:'17' }
const brazilMap = brazil as unknown as { viewBox: string; locations: { id: string; name: string; path: string }[] }

function App() {
  const [diseases, setDiseases] = useState<Disease[]>([])
  const [records, setRecords] = useState<RecordRow[]>([])
  const [municipalityRecords, setMunicipalityRecords] = useState<RecordRow[]>([])
  const [municipalityAreas, setMunicipalityAreas] = useState<Array<{ id: string; ibge_code: string; name: string; state_uf: string | null; area_type: string }>>([])
  const [municipalityLoading, setMunicipalityLoading] = useState(false)
  const [municipalityAreasLoaded, setMunicipalityAreasLoaded] = useState(false)
  const [municipalityError, setMunicipalityError] = useState('')
  const [selectedDisease, setSelectedDisease] = useState('all')
  const [selectedYear, setSelectedYear] = useState('all')
  const [selectedMetric, setSelectedMetric] = useState<'cases' | 'deaths'>('cases')
  const [selectedArea, setSelectedArea] = useState('BR')
  const [hoveredUf, setHoveredUf] = useState<string | null>(null)
  const [mapZoom, setMapZoom] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [activeNav, setActiveNav] = useState('Visão geral')
  const [compareDiseaseA, setCompareDiseaseA] = useState('')
  const [compareDiseaseB, setCompareDiseaseB] = useState('')
  const [compareMetric, setCompareMetric] = useState<'cases' | 'deaths'>('cases')
  const [stateCompareDisease, setStateCompareDisease] = useState('')
  const [stateCompareMetric, setStateCompareMetric] = useState<'cases' | 'deaths'>('cases')
  const [stateCompareA, setStateCompareA] = useState('BA')
  const [stateCompareB, setStateCompareB] = useState('SP')
  const [municipalityCompareDisease, setMunicipalityCompareDisease] = useState('')
  const [municipalityCompareMetric, setMunicipalityCompareMetric] = useState<'cases' | 'deaths'>('cases')
  const [municipalityCompareA, setMunicipalityCompareA] = useState('')
  const [municipalityCompareB, setMunicipalityCompareB] = useState('')
  const [municipalitySearchA, setMunicipalitySearchA] = useState('')
  const [municipalitySearchB, setMunicipalitySearchB] = useState('')
  const [detailDiseaseId, setDetailDiseaseId] = useState<string | null>(null)
  const [accessibilityOpen, setAccessibilityOpen] = useState(false)
  const [largeText, setLargeText] = useState(false)
  const [highContrast, setHighContrast] = useState(false)
  const [grayscale, setGrayscale] = useState(false)
  const [readableFont, setReadableFont] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(false)

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('dadossaude-accessibility') || '{}')
      setLargeText(Boolean(saved.largeText))
      setHighContrast(Boolean(saved.highContrast))
      setGrayscale(Boolean(saved.grayscale))
      setReadableFont(Boolean(saved.readableFont))
      setReducedMotion(Boolean(saved.reducedMotion))
    } catch { /* Preferências inválidas não impedem o uso do painel. */ }
  }, [])

  useEffect(() => {
    const preferences = { largeText, highContrast, grayscale, readableFont, reducedMotion }
    try { window.localStorage.setItem('dadossaude-accessibility', JSON.stringify(preferences)) } catch { /* Armazenamento pode estar indisponível. */ }
  }, [largeText, highContrast, grayscale, readableFont, reducedMotion])

  useEffect(() => {
    const targetIds: Record<string, string> = {
      'Visão geral': 'section-overview', 'Doenças': 'section-diseases',
      'Visão territorial': 'section-territorial', 'Mapa epidemiológico': 'section-map',
      'Detalhamento municipal': 'section-municipal', 'Comparações': 'section-comparisons',
      'Análise regional': 'section-regional', 'Fontes e metodologia': 'section-methodology', 'Ficha da doença': 'section-disease-detail',
    }
    const timer = window.setTimeout(() => {
      document.getElementById(targetIds[activeNav])?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 80)
    return () => window.clearTimeout(timer)
  }, [activeNav])

  useEffect(() => {
    let alive = true
    async function load() {
      if (!supabase) {
        setLoading(false)
        return
      }
      const client = supabase
      const diseaseResult = await client.from('diseases').select('id, slug, name, description').order('name')
      const allRecords: RecordRow[] = []
      let recordError: { message: string } | null = null
      const pageSize = 1000
      let lastId = 0
      let finished = false

      // Paginação por cursor (id) evita OFFSETs grandes e timeouts no PostgREST.
      while (!finished && !recordError) {
        const { data, error: pageError } = await client
          .from('epidemiological_records')
          .select('id, disease_id, geographic_area_id, reference_year, reference_period, metric, value, data_status, updated_at_source, geographic_areas!inner(ibge_code, name, state_uf, area_type)')
          .or('area_type.eq.country,area_type.eq.state', { foreignTable: 'geographic_areas' })
          .gt('id', lastId)
          .order('id')
          .limit(pageSize)

        if (pageError) {
          recordError = pageError
          break
        }

        const page = (data ?? []) as RecordRow[]
        allRecords.push(...page)
        if (page.length < pageSize) {
          finished = true
        } else {
          lastId = page[page.length - 1].id
        }
      }
      if (!alive) return
      if (diseaseResult.error || recordError) {
        setError(diseaseResult.error?.message || recordError?.message || 'Não foi possível carregar os dados.')
      } else {
        setDiseases(diseaseResult.data ?? [])
        setRecords(allRecords)
        const dengue = (diseaseResult.data ?? []).find((d: Disease) => d.slug === 'dengue')
        if (dengue) setSelectedDisease(dengue.id)
      }
      setLoading(false)
    }
    load()
    return () => { alive = false }
  }, [])

  // Carrega apenas o catálogo de municípios. O histórico epidemiológico é buscado
  // depois, limitado aos dois municípios e ao indicador escolhidos.
  useEffect(() => {
    if (activeNav !== 'Comparações' || municipalityAreasLoaded || !supabase) return
    let alive = true
    async function loadMunicipalityAreas() {
      setMunicipalityLoading(true)
      setMunicipalityError('')
      const allAreas: Array<{ id: string; ibge_code: string; name: string; state_uf: string | null; area_type: string }> = []
      const pageSize = 1000
      try {
        for (let from = 0; alive; from += pageSize) {
          const { data, error: pageError } = await supabase!
            .from('geographic_areas')
            .select('id, ibge_code, name, state_uf, area_type')
            .eq('area_type', 'municipality')
            .order('name')
            .range(from, from + pageSize - 1)
          if (pageError) throw pageError
          const page = data ?? []
          allAreas.push(...page)
          if (page.length < pageSize) break
        }
        if (alive) {
          setMunicipalityAreas(allAreas)
          setMunicipalityAreasLoaded(true)
        }
      } catch (e) {
        if (alive) setMunicipalityError(e instanceof Error ? e.message : 'Falha ao carregar a lista de municípios.')
      } finally {
        if (alive) setMunicipalityLoading(false)
      }
    }
    loadMunicipalityAreas()
    return () => { alive = false }
  }, [activeNav, municipalityAreasLoaded])


  const filtered = useMemo(() => records.filter((row) =>
    (selectedDisease === 'all' || row.disease_id === selectedDisease) &&
    (selectedYear === 'all' || String(row.reference_year) === selectedYear) &&
    (getArea(row)?.ibge_code === selectedArea)
  ), [records, selectedDisease, selectedYear, selectedArea])

  const chartData = useMemo(() => {
    const byYear = new Map<number, number>()
    filtered.filter(r => r.metric === selectedMetric).forEach(r => {
      byYear.set(r.reference_year, (byYear.get(r.reference_year) ?? 0) + Number(r.value))
    })
    return Array.from(byYear, ([year, value]) => ({ year, value })).sort((a, b) => a.year - b.year)
  }, [filtered, selectedMetric])

  const caseRows = filtered.filter(r => r.metric === 'cases')
  const deathRows = filtered.filter(r => r.metric === 'deaths')
  const totalCases = selectedDisease === 'all' || caseRows.length === 0 ? null : caseRows.reduce((sum, r) => sum + Number(r.value), 0)
  const totalDeaths = selectedDisease === 'all' || deathRows.length === 0 ? null : deathRows.reduce((sum, r) => sum + Number(r.value), 0)
  const lastYear = filtered.length ? Math.max(...filtered.map(r => r.reference_year)) : null
  const latestRecord = filtered.filter(r => r.metric === selectedMetric).sort((a, b) => b.reference_year - a.reference_year)[0]
  const latestStatus = latestRecord?.data_status === 'preliminary' ? `Preliminar${latestRecord.reference_period ? ` — ${latestRecord.reference_period}` : ''}` : latestRecord?.updated_at_source ? `Fonte atualizada em ${new Date(`${latestRecord.updated_at_source}T00:00:00`).toLocaleDateString('pt-BR')}` : 'Conforme publicação oficial'
  const diseaseCount = diseases.length
  const selectedDiseaseInfo = diseases.find(d => d.id === selectedDisease)
  const casesLabel = selectedDiseaseInfo?.slug === 'malaria' ? 'Notificações positivas SIVEP' : selectedDiseaseInfo?.slug === 'chikungunya' ? 'Notificações não descartadas SINAN' : selectedDiseaseInfo?.slug === 'hanseniase' ? 'Casos novos' : ['covid-19', 'influenza'].includes(selectedDiseaseInfo?.slug ?? '') ? 'Hospitalizações por SRAG' : ['dengue', 'zika'].includes(selectedDiseaseInfo?.slug ?? '') ? 'Casos prováveis' : 'Casos / registros'
  const selectedAreaName = selectedArea === 'BR' ? 'Brasil' : (() => { const match = records.find(r => getArea(r)?.ibge_code === selectedArea); return match ? getArea(match)?.name : undefined })() ?? 'Unidade federativa'
  const mapCandidates = selectedDisease === 'all' ? [] : records.filter(r => r.disease_id === selectedDisease && r.metric === selectedMetric && getArea(r)?.area_type === 'state' && (selectedYear === 'all' || String(r.reference_year) === selectedYear))
  const mapYear = selectedYear === 'all' ? (mapCandidates.length ? Math.max(...mapCandidates.map(r => r.reference_year)) : null) : Number(selectedYear)
  const mapRows = mapYear === null ? [] : mapCandidates.filter(r => r.reference_year === mapYear)
  const mapValueByUf = new Map(mapRows.map(r => [getArea(r)?.state_uf ?? '', Number(r.value)]))
  const mapMax = Math.max(1, ...Array.from(mapValueByUf.values()))
  const rankedMapRows = [...mapRows].sort((a, b) => Number(b.value) - Number(a.value))
  const selectedStateRow = mapRows.find(r => getArea(r)?.ibge_code === selectedArea)
  const selectedStateRank = rankedMapRows.findIndex(r => getArea(r)?.ibge_code === selectedArea) + 1
  const mapStateTotal = mapRows.reduce((sum, row) => sum + Number(row.value), 0)
  const hoveredStateName = brazilMap.locations.find(location => location.id.toUpperCase() === hoveredUf)?.name

  const nationalRows = records.filter(r => getArea(r)?.area_type === 'country' && getArea(r)?.ibge_code === 'BR')
  const panoramaRows = nationalRows.filter(r => r.metric === selectedMetric && (selectedYear === 'all' || String(r.reference_year) === selectedYear))
  const panoramaByDisease = diseases.map(d => {
    const rows = panoramaRows.filter(r => r.disease_id === d.id)
    const firstYear = rows.length ? Math.min(...rows.map(r => r.reference_year)) : null
    const latestYear = rows.length ? Math.max(...rows.map(r => r.reference_year)) : null
    // Em "Todo o período", acumula todos os anos disponíveis da doença, não apenas o último ano.
    const chosenRows = rows
    return { id: d.id, name: d.name, year: latestYear, firstYear, value: chosenRows.reduce((sum, r) => sum + Number(r.value), 0), records: chosenRows.length, status: chosenRows.some(r => r.data_status === 'preliminary') ? 'Inclui dados preliminares' : chosenRows.length ? 'Disponível' : 'Sem dados' }
  }).filter(item => item.records > 0).sort((a, b) => b.value - a.value)
  const panoramaMax = Math.max(1, ...panoramaByDisease.map(item => item.value))
  const panoramaRecordCount = panoramaByDisease.reduce((sum, item) => sum + item.records, 0)
  const exportRows = filtered.filter(r => r.metric === selectedMetric)
  const comparableDiseases = diseases.filter(d => nationalRows.some(r => r.disease_id === d.id && r.metric === compareMetric))
  const defaultCompareA = comparableDiseases.find(d => d.slug === 'dengue')?.id ?? comparableDiseases[0]?.id ?? ''
  const defaultCompareB = comparableDiseases.find(d => d.id !== (compareDiseaseA || defaultCompareA))?.id ?? ''
  const activeCompareA = comparableDiseases.some(d => d.id === compareDiseaseA) ? compareDiseaseA : defaultCompareA
  const activeCompareB = comparableDiseases.some(d => d.id === compareDiseaseB && d.id !== activeCompareA) ? compareDiseaseB : defaultCompareB
  const compareRowsA = nationalRows.filter(r => r.disease_id === activeCompareA && r.metric === compareMetric)
  const compareRowsB = nationalRows.filter(r => r.disease_id === activeCompareB && r.metric === compareMetric)
  const comparisonYears = Array.from(new Set([...compareRowsA, ...compareRowsB].map(r => r.reference_year))).sort((a,b) => a-b)
  const comparisonChartData = comparisonYears.map(year => ({
    year,
    diseaseA: compareRowsA.find(r => r.reference_year === year)?.value ?? null,
    diseaseB: compareRowsB.find(r => r.reference_year === year)?.value ?? null,
  }))
  const latestCompareA = [...compareRowsA].sort((a,b) => b.reference_year-a.reference_year)[0]
  const latestCompareB = [...compareRowsB].sort((a,b) => b.reference_year-a.reference_year)[0]
  const compareNameA = diseases.find(d => d.id === activeCompareA)?.name ?? 'Doença A'
  const compareNameB = diseases.find(d => d.id === activeCompareB)?.name ?? 'Doença B'

  // Comparação estadual usa exclusivamente os registros já carregados do Supabase.
  const stateComparableDiseases = diseases.filter(d => records.some(r =>
    r.disease_id === d.id && r.metric === stateCompareMetric && getArea(r)?.area_type === 'state'
  ))
  const activeStateDisease = stateComparableDiseases.some(d => d.id === stateCompareDisease)
    ? stateCompareDisease : stateComparableDiseases[0]?.id ?? ''
  const availableStateRows = records.filter(r =>
    r.disease_id === activeStateDisease && r.metric === stateCompareMetric &&
    getArea(r)?.area_type === 'state' &&
    (selectedYear === 'all' || String(r.reference_year) === selectedYear)
  )
  const stateOptions = Array.from(new Map<string, string>(availableStateRows.map(r => {
    const area = getArea(r)
    return [area?.state_uf ?? '', area?.name ?? ''] as [string, string]
  })).entries()).filter(([uf, name]) => uf && name).sort((a,b) => a[1].localeCompare(b[1], 'pt-BR'))
  const activeStateA = stateOptions.some(([uf]) => uf === stateCompareA) ? stateCompareA : stateOptions[0]?.[0] ?? ''
  const activeStateB = stateOptions.some(([uf]) => uf === stateCompareB && uf !== activeStateA)
    ? stateCompareB : stateOptions.find(([uf]) => uf !== activeStateA)?.[0] ?? ''
  const stateNameA = stateOptions.find(([uf]) => uf === activeStateA)?.[1] ?? 'Estado A'
  const stateNameB = stateOptions.find(([uf]) => uf === activeStateB)?.[1] ?? 'Estado B'
  const stateRowsA = availableStateRows.filter(r => getArea(r)?.state_uf === activeStateA)
  const stateRowsB = availableStateRows.filter(r => getArea(r)?.state_uf === activeStateB)
  const stateLatestA = [...stateRowsA].sort((a,b) => b.reference_year-a.reference_year)[0]
  const stateLatestB = [...stateRowsB].sort((a,b) => b.reference_year-a.reference_year)[0]
  const stateComparisonYears = Array.from(new Set([...stateRowsA, ...stateRowsB].map(r => r.reference_year))).sort((a,b) => a-b)
  const stateComparisonChartData = stateComparisonYears.map(year => ({
    year,
    stateA: stateRowsA.find(r => r.reference_year === year)?.value ?? null,
    stateB: stateRowsB.find(r => r.reference_year === year)?.value ?? null,
  }))

  // Comparação municipal: lista e séries vêm exclusivamente dos registros municipais do Supabase.
  const municipalityComparableDiseases = diseases.filter(d =>
    ['dengue', 'covid-19', 'influenza', 'malaria'].includes(d.slug) &&
    (municipalityCompareMetric === 'cases' || ['covid-19', 'influenza'].includes(d.slug))
  )
  const activeMunicipalityDisease = municipalityComparableDiseases.some(d => d.id === municipalityCompareDisease)
    ? municipalityCompareDisease : municipalityComparableDiseases[0]?.id ?? ''
  const municipalityOptions = municipalityAreas.map(area => [area.id, { name: area.name, uf: area.state_uf ?? '', ibge: area.ibge_code }] as [string, { name: string; uf: string; ibge: string }])
    .sort((a,b) => a[1].name.localeCompare(b[1].name, 'pt-BR') || a[1].uf.localeCompare(b[1].uf))
  const normalizeMunicipalitySearch = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim()
  const defaultMunicipalityA = municipalityOptions.find(([id, info]) => info.name.toLocaleLowerCase('pt-BR') === 'salvador' && info.uf === 'BA')?.[0] ?? municipalityOptions[0]?.[0] ?? ''
  const activeMunicipalityA = municipalityOptions.some(([id]) => id === municipalityCompareA) ? municipalityCompareA : defaultMunicipalityA
  const defaultMunicipalityB = municipalityOptions.find(([id]) => id !== activeMunicipalityA)?.[0] ?? ''
  const activeMunicipalityB = municipalityOptions.some(([id]) => id === municipalityCompareB && id !== activeMunicipalityA)
    ? municipalityCompareB : defaultMunicipalityB
  const filteredMunicipalityOptionsA = municipalityOptions.filter(([id, info]) =>
    id === activeMunicipalityA || `${info.name} ${info.uf} ${info.ibge}`.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(normalizeMunicipalitySearch(municipalitySearchA))
  )
  const filteredMunicipalityOptionsB = municipalityOptions.filter(([id, info]) => id !== activeMunicipalityA && (
    id === activeMunicipalityB || `${info.name} ${info.uf} ${info.ibge}`.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(normalizeMunicipalitySearch(municipalitySearchB))
  ))
  const availableMunicipalityRows = municipalityRecords.filter(r =>
    (selectedYear === 'all' || String(r.reference_year) === selectedYear)
  )
  const municipalityInfoA = municipalityOptions.find(([code]) => code === activeMunicipalityA)?.[1]
  const municipalityInfoB = municipalityOptions.find(([code]) => code === activeMunicipalityB)?.[1]
  const municipalityNameA = municipalityInfoA ? `${municipalityInfoA.name} (${municipalityInfoA.uf})` : 'Município A'
  const municipalityNameB = municipalityInfoB ? `${municipalityInfoB.name} (${municipalityInfoB.uf})` : 'Município B'
  const municipalityRowsA = availableMunicipalityRows.filter(r => r.geographic_area_id === activeMunicipalityA)
  const municipalityRowsB = availableMunicipalityRows.filter(r => r.geographic_area_id === activeMunicipalityB)
  const municipalityLatestA = [...municipalityRowsA].sort((a,b) => b.reference_year-a.reference_year)[0]
  const municipalityLatestB = [...municipalityRowsB].sort((a,b) => b.reference_year-a.reference_year)[0]
  const municipalityComparisonYears = Array.from(new Set([...municipalityRowsA, ...municipalityRowsB].map(r => r.reference_year))).sort((a,b) => a-b)
  const municipalityComparisonChartData = municipalityComparisonYears.map(year => ({
    year,
    municipalityA: municipalityRowsA.find(r => r.reference_year === year)?.value ?? null,
    municipalityB: municipalityRowsB.find(r => r.reference_year === year)?.value ?? null,
  }))
  useEffect(() => {
    if (activeNav !== 'Comparações' || !supabase || !activeMunicipalityDisease || !activeMunicipalityA || !activeMunicipalityB) return
    let alive = true
    async function loadSelectedMunicipalities() {
      setMunicipalityLoading(true)
      setMunicipalityError('')
      try {
        const { data, error: queryError } = await supabase!
          .from('epidemiological_records')
          .select('id, disease_id, geographic_area_id, reference_year, reference_period, metric, value, data_status, updated_at_source, geographic_areas!inner(ibge_code, name, state_uf, area_type)')
          .eq('disease_id', activeMunicipalityDisease)
          .eq('metric', municipalityCompareMetric)
          .in('geographic_area_id', [activeMunicipalityA, activeMunicipalityB])
          .order('reference_year')
        if (queryError) throw queryError
        if (alive) setMunicipalityRecords((data ?? []) as RecordRow[])
      } catch (e) {
        if (alive) {
          setMunicipalityRecords([])
          setMunicipalityError(e instanceof Error ? e.message : 'Falha ao consultar os dados dos municípios selecionados.')
        }
      } finally {
        if (alive) setMunicipalityLoading(false)
      }
    }
    loadSelectedMunicipalities()
    return () => { alive = false }
  }, [activeNav, activeMunicipalityDisease, municipalityCompareMetric, activeMunicipalityA, activeMunicipalityB])


  const ufRegion: Record<string,string> = {
    AC:'Norte', AP:'Norte', AM:'Norte', PA:'Norte', RO:'Norte', RR:'Norte', TO:'Norte',
    AL:'Nordeste', BA:'Nordeste', CE:'Nordeste', MA:'Nordeste', PB:'Nordeste', PE:'Nordeste', PI:'Nordeste', RN:'Nordeste', SE:'Nordeste',
    DF:'Centro-Oeste', GO:'Centro-Oeste', MT:'Centro-Oeste', MS:'Centro-Oeste',
    ES:'Sudeste', MG:'Sudeste', RJ:'Sudeste', SP:'Sudeste',
    PR:'Sul', RS:'Sul', SC:'Sul',
  }
  const stateRowsForRegion = records.filter(r =>
    r.disease_id === selectedDisease && r.metric === selectedMetric &&
    getArea(r)?.area_type === 'state' && (selectedYear === 'all' || String(r.reference_year) === selectedYear)
  )
  const regionalYear = selectedYear === 'all'
    ? (stateRowsForRegion.length ? Math.max(...stateRowsForRegion.map(r => r.reference_year)) : null)
    : Number(selectedYear)
  const regionalRows = regionalYear === null ? [] : stateRowsForRegion.filter(r => r.reference_year === regionalYear)
  const regionNames = ['Norte','Nordeste','Centro-Oeste','Sudeste','Sul']
  const regionalData = regionNames.map(region => ({
    region,
    value: regionalRows.filter(r => ufRegion[getArea(r)?.state_uf ?? ''] === region).reduce((sum,r) => sum + Number(r.value),0),
    states: new Set(regionalRows.filter(r => ufRegion[getArea(r)?.state_uf ?? ''] === region).map(r => getArea(r)?.state_uf)).size,
  }))
  const regionalTotal = regionalData.reduce((sum,r) => sum + r.value,0)
  const regionalMax = Math.max(1,...regionalData.map(r => r.value))

  const navItems = [
    { label: 'Visão geral', icon: LayoutDashboard },
    { label: 'Doenças', icon: HeartPulse },
    { label: 'Visão territorial', icon: Globe2 },
    { label: 'Mapa epidemiológico', icon: MapIcon },
    { label: 'Detalhamento municipal', icon: MapPin },
    { label: 'Comparações', icon: BarChart3 },
    { label: 'Análise regional', icon: Globe2 },
    { label: 'Fontes e metodologia', icon: Database },
  ]

  return (
    <div className={['app-shell', largeText ? 'accessibility-large-text' : '', highContrast ? 'accessibility-high-contrast' : '', grayscale ? 'accessibility-grayscale' : '', readableFont ? 'accessibility-readable-font' : '', reducedMotion ? 'accessibility-reduced-motion' : ''].filter(Boolean).join(' ')}>
      <a className="skip-link" href="#main-content">Pular para o conteúdo principal</a>
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><Activity size={21} strokeWidth={2.5} /></div>
          <div><strong>Saúde em Dados</strong></div>
          <button className="mobile-close" onClick={() => setMobileOpen(false)} aria-label="Fechar menu">×</button>
        </div>
        <div className="workspace-label">PAINEL NACIONAL</div>
        <nav className="nav-list">
          {navItems.map(({ label, icon: Icon }) => (
            <button key={label} className={`nav-item ${activeNav === label ? 'active' : ''}`} onClick={() => { setActiveNav(label); setMobileOpen(false) }}>
              <Icon size={18} /><span>{label}</span>{label === 'Visão geral' && <i />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="trust-card"><ShieldCheck size={18} /><div><b>Dados com transparência</b><span>Fontes oficiais e metodologia documentada.</span></div></div>
          <div className="sidebar-version">SAÚDE EM DADOS <span>v1.0</span></div>
        </div>
      </aside>

      {mobileOpen && <button className="mobile-scrim" onClick={() => setMobileOpen(false)} aria-label="Fechar menu" />}
      <main id="main-content" className="main-content" tabIndex={-1}>
        <header className="topbar">
          <button className="menu-toggle" onClick={() => setMobileOpen(true)} aria-label="Abrir menu"><Menu size={21}/></button>
          <div className="breadcrumb">Painel <span>/</span> <b>{activeNav}</b></div>
          <div className="topbar-right"><span className="live-dot" /> <span>Brasil</span><div className="avatar">BR</div></div>
        </header>

        <div className="page-wrap">
          <section id="section-overview" className="welcome-row">
            <div>
              <div className="eyebrow"><span /> OBSERVATÓRIO EPIDEMIOLÓGICO</div>
              <h1>{activeNav === 'Visão geral' ? 'Panorama da saúde no Brasil' : activeNav}</h1>
              <p>Acompanhe indicadores epidemiológicos e séries históricas em um só lugar.</p>
            </div>
            <div className="export-actions"><button className="export-button" onClick={() => downloadDataset(exportRows, diseases, 'csv')}><ArrowDownToLine size={16}/> CSV</button><button className="export-button" onClick={() => downloadDataset(exportRows, diseases, 'xls')}><ArrowDownToLine size={16}/> Excel</button></div>
          </section>

          <section className="filter-bar">
            <div className="filter-heading"><SlidersHorizontal size={17}/><b>Filtros</b></div>
            <label>DOENÇA<select value={selectedDisease} onChange={e => setSelectedDisease(e.target.value)}><option value="all">Todas as doenças</option>{[...diseases].sort((a,b) => a.name.localeCompare(b.name, "pt-BR")).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select><ChevronDown size={14}/></label>
            <label>LOCALIDADE<select value={selectedArea} onChange={e => setSelectedArea(e.target.value)}><option value="BR">Brasil</option>{Array.from(new Map(records.map(r => [getArea(r)?.ibge_code, getArea(r)?.name])).entries()).filter(([code]) => code && code !== 'BR').map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select><ChevronDown size={14}/></label>
            <label>ANO<select value={selectedYear} onChange={e => setSelectedYear(e.target.value)}><option value="all">Todo o período</option>{years.map(y => <option key={y} value={y}>{y}</option>)}</select><ChevronDown size={14}/></label>
            <div className="filter-note"><Filter size={14}/> Filtros aplicados automaticamente</div>
          </section>

          {!isSupabaseConfigured && <div className="notice warning"><AlertCircle size={18}/><div><b>Conexão com o banco pendente</b><span>Configure a URL e a chave publishable do Supabase nas variáveis de ambiente para carregar os indicadores.</span></div></div>}
          {error && <div className="notice warning"><AlertCircle size={18}/><div><b>Falha ao consultar o banco</b><span>{error}</span></div></div>}

          {activeNav === 'Ficha da doença' && detailDiseaseId && <DiseaseSheet disease={diseases.find(d => d.id === detailDiseaseId) ?? null} records={records.filter(r => r.disease_id === detailDiseaseId)} selectedYear={selectedYear} selectedArea={selectedArea} metric={selectedMetric} casesLabel={casesLabel} onBack={() => { setDetailDiseaseId(null); setActiveNav('Doenças') }} />}

          <section className="metric-grid">
            <MetricCard label={casesLabel.toUpperCase()} value={loading ? '—' : totalCases === null ? '—' : totalCases.toLocaleString('pt-BR')} icon={Activity} tone="blue" foot={selectedDisease === 'all' ? 'Selecione uma doença para ver o total' : 'Indicador conforme definição da fonte'} />
            <MetricCard label="ÓBITOS REGISTRADOS" value={loading ? '—' : totalDeaths === null ? '—' : totalDeaths.toLocaleString('pt-BR')} icon={HeartPulse} tone="red" foot={selectedDisease === 'all' ? 'Selecione uma doença para ver o total' : 'Óbitos registrados'} />
            <MetricCard label="DOENÇAS MONITORADAS" value={loading ? '—' : String(diseaseCount || 9).padStart(2, '0')} icon={Stethoscope} tone="green" foot="Doenças no escopo do observatório" />
            <MetricCard label="ÚLTIMO ANO DISPONÍVEL" value={loading ? '—' : lastYear ? String(lastYear) : '—'} icon={TrendingUp} tone="purple" foot="Conforme registros importados" />
          </section>

          {activeNav === 'Visão geral' && <section className="panel analysis-panel panorama-panel">
            <div className="panel-heading"><div><span className="panel-kicker">CONSOLIDAÇÃO NACIONAL</span><h2>Panorama consolidado das doenças</h2><p>Visão conjunta dos registros nacionais já disponíveis no banco de dados.</p></div></div>
            <div className="panorama-summary">
              <div><strong>{panoramaByDisease.length}</strong><span>doenças com dados nacionais</span></div>
              <div><strong>{panoramaRecordCount.toLocaleString('pt-BR')}</strong><span>registros na seleção</span></div>
              <div><strong>{panoramaByDisease.length ? Math.min(...panoramaByDisease.map(item => item.year ?? 0)) : '—'}–{panoramaByDisease.length ? Math.max(...panoramaByDisease.map(item => item.year ?? 0)) : '—'}</strong><span>anos cobertos pelas séries exibidas</span></div>
            </div>
            <div className="panorama-heading-row"><div><b>Registros por doença</b><span>{selectedMetric === 'cases' ? 'Indicador de casos / notificações / hospitalizações' : 'Óbitos registrados'} · {selectedYear === 'all' ? 'acumulado de todos os anos disponíveis' : selectedYear}</span></div></div>
            {panoramaByDisease.length ? <div className="panorama-ranking">{panoramaByDisease.map((item, index) => <div className="panorama-row" key={item.id}>
              <div className="panorama-row-top"><span className="panorama-rank">{index + 1}</span><b>{item.name}</b><small>{selectedYear === 'all' ? `${item.firstYear}–${item.year}` : item.year} · {item.status}</small><strong>{item.value.toLocaleString('pt-BR')}</strong></div>
              <div className="panorama-track"><i style={{width: (item.value / panoramaMax * 100) + '%'}} /></div>
            </div>)}</div> : <EmptyState title="Ainda não há dados nacionais para esta seleção" text="O panorama utiliza somente os registros nacionais já importados. Escolha outra métrica ou ano para consultar a cobertura disponível."/>}
            <p className="analysis-disclaimer">A lista reúne os valores publicados por cada doença, mas não soma doenças diferentes em um total único: casos prováveis, notificações positivas, notificações não descartadas e hospitalizações têm definições distintas. Quando o ano está em “Todo o período”, são acumulados os registros de todos os anos disponíveis para cada doença; o intervalo exibido pode variar entre elas. Doenças sem dados nacionais não aparecem nesta classificação.</p>
          </section>}

          {activeNav !== 'Ficha da doença' && <section className="content-grid">
            <div className="panel chart-panel">
              <div className="panel-heading"><div><span className="panel-kicker">SÉRIE HISTÓRICA</span><h2>Evolução dos indicadores</h2><p>{selectedMetric === 'cases' ? casesLabel : ['covid-19', 'influenza'].includes(selectedDiseaseInfo?.slug ?? '') ? 'Óbitos por SRAG' : 'Óbitos confirmados'} por ano — {selectedAreaName}</p></div><div style={{display:'flex',alignItems:'center',gap:10}}><select aria-label="Métrica do gráfico" value={selectedMetric} onChange={e => setSelectedMetric(e.target.value as 'cases' | 'deaths')} style={{border:'1px solid #dce5eb',borderRadius:9,padding:'9px 11px',background:'#fff',color:'#334155',fontSize:12}}><option value="cases">{casesLabel}</option><option value="deaths">{['covid-19', 'influenza'].includes(selectedDiseaseInfo?.slug ?? '') ? 'Óbitos por SRAG' : 'Óbitos confirmados'}</option></select><button className="icon-button" aria-label="Ajuda"><CircleHelp size={18}/></button></div></div>
              {selectedDisease === 'all' ? <EmptyState title="Selecione uma doença" text="Os indicadores de doenças diferentes não são somados, pois podem ter definições e critérios distintos."/> : filtered.filter(r => r.metric === selectedMetric).length === 0 ? <EmptyState title="Ainda não há esta métrica" text="Não há uma série oficial importada para esta doença, localidade e métrica selecionadas."/> : chartData.length > 0 ? <div className="chart-visual chart-visual-overview"><ResponsiveContainer width="100%" height="100%"><LineChart data={chartData} margin={{ top: 16, right: 18, left: 4, bottom: 4 }}><CartesianGrid stroke="#25435b" strokeDasharray="3 6" vertical={false}/><XAxis dataKey="year" tick={{ fill: '#91a9c1', fontSize: 11 }} tickLine={false} axisLine={{stroke:'#35536c'}} tickMargin={10} minTickGap={18}/><YAxis tickFormatter={(value) => new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits:1 }).format(Number(value))} tick={{ fill: '#91a9c1', fontSize: 10 }} tickLine={false} axisLine={false} width={58} tickMargin={8} domain={[0,'auto']}/><Tooltip content={<ChartTooltip />} cursor={{stroke:'#5a7b95',strokeDasharray:'4 4'}}/><Line type="monotone" dataKey="value" name={selectedMetric === 'cases' ? casesLabel : ['covid-19', 'influenza'].includes(selectedDiseaseInfo?.slug ?? '') ? 'Óbitos por SRAG' : 'Óbitos confirmados'} stroke="#43d5c4" strokeWidth={3} dot={false} activeDot={{r:6,fill:'#43d5c4',stroke:'#10263b',strokeWidth:3}} connectNulls={false} animationDuration={850}/></LineChart></ResponsiveContainer></div> : <div className="data-table-wrap"><table><thead><tr><th>Ano</th><th>Métrica</th><th>Valor</th><th>Status</th></tr></thead><tbody>{filtered.slice(0, 12).map(r => <tr key={r.id}><td>{r.reference_year}</td><td>{r.metric}</td><td>{Number(r.value).toLocaleString('pt-BR')}</td><td><span className="status">{r.data_status}</span></td></tr>)}</tbody></table></div>}
              <div className="chart-foot"><span><i className="legend-dot"/> {selectedMetric === 'cases' ? casesLabel : 'Óbitos confirmados'}</span><span>{latestStatus}</span><span>Fonte: Ministério da Saúde — conforme doença selecionada</span></div>
            </div>
            <div className="panel source-panel">
              <div className="panel-heading"><div><span className="panel-kicker">COBERTURA</span><h2>Doenças monitoradas</h2><p>Escopo inicial do projeto</p></div></div>
              <div id="section-diseases" className="disease-list">
                {(diseases.length ? diseases : [
                  {id:'d1',name:'Dengue'},{id:'d2',name:'Chikungunya'},{id:'d3',name:'Zika'},{id:'d4',name:'Influenza'},{id:'d5',name:'Febre amarela'},{id:'d6',name:'COVID-19'},{id:'d7',name:'Tuberculose'},{id:'d8',name:'Hanseníase'},{id:'d9',name:'Malária'}
                ]).map((d, i) => {
                  const Icon = diseaseIcons[i % diseaseIcons.length]
                  const count = records.filter(r => r.disease_id === d.id).length
                  return <button className="disease-row" key={d.id} onClick={() => { if (diseases.some(x => x.id === d.id)) { setSelectedDisease(d.id); setDetailDiseaseId(d.id); setActiveNav('Ficha da doença') } }}><span className="disease-icon"><Icon size={16}/></span><span>{d.name}</span><small>Ver ficha →</small></button>
                })}
              </div>
              <button className="text-link" onClick={() => setActiveNav('Doenças')}>Ver catálogo completo <span>→</span></button>
            </div>
          </section>}          {activeNav === 'Visão territorial' && <section id="section-territorial" className="panel territorial-overview">
            <div className="panel-heading"><div><span className="panel-kicker">INTELIGÊNCIA GEOGRÁFICA</span><h2>Panorama epidemiológico por região</h2><p>Distribuição dos registros estaduais disponíveis no Supabase.</p></div><span className="territorial-year">{regionalYear ?? '—'}</span></div>
            {selectedDisease === 'all' ? <EmptyState title="Escolha uma doença" text="Selecione uma doença no filtro superior para visualizar a distribuição territorial sem misturar indicadores diferentes."/> : regionalRows.length === 0 ? <EmptyState title="Sem cobertura territorial para esta seleção" text="Não há registros por estado para a doença, métrica e período selecionados. Os totais nacionais não são redistribuídos artificialmente entre regiões."/> : <>
              <div className="territorial-region-grid">
                {regionalData.map(item => <button className="territorial-region-card" key={item.region} onClick={() => setActiveNav('Análise regional')}>
                  <span>{item.region}</span><strong>{item.value.toLocaleString('pt-BR')}</strong><small>{item.states} de {item.region === 'Norte' ? 7 : item.region === 'Nordeste' ? 9 : item.region === 'Centro-Oeste' ? 4 : item.region === 'Sudeste' ? 4 : 3} UFs com registros</small>
                  <i><b style={{width:`${regionalTotal ? item.value / regionalTotal * 100 : 0}%`}}/></i>
                </button>)}
              </div>
              <div className="territorial-coverage"><div><b>{new Set(regionalRows.map(r => getArea(r)?.state_uf)).size}/27</b><span>unidades federativas com dados</span></div><div><b>{regionalTotal.toLocaleString('pt-BR')}</b><span>registros estaduais somados</span></div><div><b>{regionalYear}</b><span>ano de referência exibido</span></div></div>
              <p className="territorial-note">A distribuição considera somente UFs com registros publicados. Estados sem dados não são tratados como zero; os números representam contagens, não taxas por população.</p>
            </>}
          </section>}
          {(activeNav === 'Mapa epidemiológico' || activeNav === 'Visão territorial') && <section id="section-map" className="panel" style={{marginTop:22,padding:24}}>
            <div className="panel-heading"><div><span className="panel-kicker">DISTRIBUIÇÃO TERRITORIAL</span><h2>{activeNav === 'Visão territorial' ? 'Explore os estados brasileiros' : 'Mapa epidemiológico por estado'}</h2><p>{selectedDisease === 'all' ? 'Selecione uma doença para visualizar o mapa.' : `${selectedMetric === 'cases' ? 'Casos prováveis' : 'Óbitos confirmados'} — ${mapYear ?? 'sem série disponível'}`}</p></div></div>
            {selectedDisease === 'all' ? <EmptyState title="Selecione uma doença" text="O mapa não combina doenças diferentes. Escolha uma doença específica no filtro acima."/> : <div className="interactive-map-layout">
              <div className="map-visual-column">
                <div className="map-instruction"><span className="map-pulse" /> Explore o território: passe o mouse, selecione estados e use os controles de zoom.</div>
                <div className="map-canvas">
                <svg viewBox={brazilMap.viewBox} role="group" aria-label={`Mapa interativo do Brasil por estado em ${mapYear ?? 'sem dados estaduais'}`} className="brazil-interactive-map">
                  <g transform={`translate(${(Number(brazilMap.viewBox.split(' ')[2]) || 1000) * (1-mapZoom)/2} ${(Number(brazilMap.viewBox.split(' ')[3]) || 1000) * (1-mapZoom)/2}) scale(${mapZoom})`}>
                  {brazilMap.locations.map(location => {
                    const uf = location.id.toUpperCase()
                    const value = mapValueByUf.get(uf)
                    const ratio = value === undefined ? 0 : value / mapMax
                    const fill = value === undefined ? '#edf1f4' : `hsl(184 64% ${Math.max(28, 91 - ratio * 55)}%)`
                    const active = selectedArea === ufToIbge[uf]
                    const hovered = hoveredUf === uf
                    return <path
                      key={location.id}
                      d={location.path}
                      fill={fill}
                      className={`map-state-shape ${active ? 'selected' : ''} ${hovered ? 'hovered' : ''}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${location.name}: ${value === undefined ? 'sem dado' : value.toLocaleString('pt-BR')}`}
                      aria-pressed={active}
                      onMouseEnter={() => setHoveredUf(uf)}
                      onMouseLeave={() => setHoveredUf(null)}
                      onFocus={() => setHoveredUf(uf)}
                      onBlur={() => setHoveredUf(null)}
                      onClick={() => setSelectedArea(ufToIbge[uf] ?? 'BR')}
                      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedArea(ufToIbge[uf] ?? 'BR') } }}
                    >
                      <title>{`${location.name}: ${value === undefined ? 'sem dado' : value.toLocaleString('pt-BR')}`}</title>
                    </path>
                  })}
                  </g>
                </svg>
                <div className="map-zoom-controls" aria-label="Controles de zoom">
                  <button onClick={() => setMapZoom(z => Math.min(2.5, Number((z + 0.25).toFixed(2))))} aria-label="Aumentar zoom" disabled={mapZoom >= 2.5}>+</button>
                  <span>{Math.round(mapZoom * 100)}%</span>
                  <button onClick={() => setMapZoom(z => Math.max(1, Number((z - 0.25).toFixed(2))))} aria-label="Diminuir zoom" disabled={mapZoom <= 1}>−</button>
                  <button onClick={() => setMapZoom(1)} aria-label="Redefinir zoom" title="Redefinir zoom">↺</button>
                </div>
                </div>
                {!mapRows.length && <div className="map-data-notice"><AlertCircle size={15}/> Esta doença não possui dados estaduais para o período selecionado. O mapa permanece disponível, mas os estados ficam sem classificação epidemiológica.</div>}
                <div className="map-hover-card" aria-live="polite">
                  {hoveredUf ? <>
                    <span>{hoveredStateName ?? hoveredUf}</span>
                    <strong>{mapValueByUf.has(hoveredUf) ? mapValueByUf.get(hoveredUf)!.toLocaleString('pt-BR') : 'Sem dados'}</strong>
                    <small>{selectedMetric === 'cases' ? casesLabel : 'Óbitos registrados'} · {mapYear}</small>
                  </> : <span className="map-hover-hint">Passe o cursor sobre um estado para ver os dados.</span>}
                </div>
                <div className="map-legend"><span>Menor ocorrência</span><i/><i/><i/><i/><span>Maior ocorrência</span><em>Sem dados</em></div>
                <p className="map-attribution">Geometria: @svg-maps/brazil, baseada em MapSVG — CC BY 4.0.</p>
              </div>
              <aside className="map-detail-column">
                <div className="map-selected-card">
                  <span className="map-detail-kicker">ESTADO SELECIONADO</span>
                  <h3>{selectedArea === 'BR' ? 'Brasil' : selectedStateRow ? getArea(selectedStateRow)?.name : 'Estado sem registro'}</h3>
                  {selectedArea === 'BR' ? <>
                    <strong>{mapRows.length ? mapStateTotal.toLocaleString('pt-BR') : '—'}</strong>
                    <small>{mapRows.length ? 'Soma dos registros estaduais disponíveis no mapa' : 'Sem desagregação por unidade federativa nesta série'}</small>
                  </> : selectedStateRow ? <>
                    <strong>{Number(selectedStateRow.value).toLocaleString('pt-BR')}</strong>
                    <small>{selectedMetric === 'cases' ? casesLabel : 'Óbitos registrados'} · {mapYear}</small>
                    <div className="map-rank-pill">{selectedStateRank}º lugar no ranking estadual</div>
                  </> : <small>Não há registro estadual para a seleção atual.</small>}
                </div>
                <div className="map-ranking-heading"><div><span className="map-detail-kicker">RANKING ESTADUAL</span><b>Estados com maiores registros</b></div><span>{rankedMapRows.length} UFs</span></div>
                <div className="map-ranking-list">
                  {rankedMapRows.slice(0, 10).map((row, index) => {
                    const area = getArea(row)
                    const isSelected = area?.ibge_code === selectedArea
                    return <button key={row.id} className={`map-ranking-row ${isSelected ? 'active' : ''}`} onClick={() => setSelectedArea(area?.ibge_code ?? 'BR')}>
                      <span className="map-ranking-position">{String(index + 1).padStart(2, '0')}</span>
                      <span className="map-ranking-name">{area?.name ?? 'UF'}</span>
                      <span className="map-ranking-value">{Number(row.value).toLocaleString('pt-BR')}</span>
                      <span className="map-ranking-bar"><i style={{width:`${Math.max(3, Number(row.value) / mapMax * 100)}%`}}/></span>
                    </button>
                  })}
                  {rankedMapRows.length === 0 && <p className="map-no-ranking">Não há registros estaduais para esta seleção.</p>}
                </div>
                <button className="map-reset-button" onClick={() => { setSelectedArea('BR'); setMapZoom(1) }}>Limpar seleção e redefinir mapa</button>
              </aside>
            </div>}
          </section>}
          {activeNav === 'Detalhamento municipal' && <div id="section-municipal"><MunicipalityExplorer stateUf={Object.entries(ufToIbge).find(([, code]) => code === selectedArea)?.[0] ?? ''} diseaseId={selectedDisease} year={selectedYear} metric={selectedMetric} records={records} diseases={diseases} onSelectState={uf => setSelectedArea(ufToIbge[uf] ?? 'BR')} /></div>}

          {activeNav === 'Comparações' && <section id="section-comparisons" className="panel analysis-panel">
            <div className="panel-heading"><div><span className="panel-kicker">ANÁLISE COMPARATIVA</span><h2>Compare a evolução de duas doenças</h2><p>Comparação de séries nacionais publicadas para o mesmo indicador.</p></div></div>
            <div className="analysis-controls">
              <label>PRIMEIRA DOENÇA<select value={activeCompareA} onChange={e => setCompareDiseaseA(e.target.value)}>{comparableDiseases.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
              <label>SEGUNDA DOENÇA<select value={activeCompareB} onChange={e => setCompareDiseaseB(e.target.value)}>{comparableDiseases.filter(d => d.id !== activeCompareA).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
              <label>INDICADOR<select value={compareMetric} onChange={e => setCompareMetric(e.target.value as 'cases' | 'deaths')}><option value="cases">Casos / registros</option><option value="deaths">Óbitos</option></select></label>
            </div>
            {comparableDiseases.length < 2 || !activeCompareA || !activeCompareB ? <EmptyState title="Comparação indisponível" text="Ainda não existem duas doenças com séries nacionais para este indicador."/> : <>
              <div className="comparison-kpis">
                <div className="comparison-kpi"><span>{compareNameA}</span><strong>{latestCompareA ? Number(latestCompareA.value).toLocaleString('pt-BR') : '—'}</strong><small>{latestCompareA ? `Último ano disponível: ${latestCompareA.reference_year}` : 'Sem série para este indicador'}</small></div>
                <div className="comparison-kpi"><span>{compareNameB}</span><strong>{latestCompareB ? Number(latestCompareB.value).toLocaleString('pt-BR') : '—'}</strong><small>{latestCompareB ? `Último ano disponível: ${latestCompareB.reference_year}` : 'Sem série para este indicador'}</small></div>
              </div>
              {comparisonChartData.length ? <div className="comparison-chart-shell"><div className="comparison-chart-heading"><div><span className="panel-kicker">SÉRIE HISTÓRICA</span><h3>Evolução anual dos indicadores</h3><p>Selecione os nomes na legenda para identificar cada série.</p></div><span className="chart-period-pill">{comparisonChartData[0]?.year}–{comparisonChartData[comparisonChartData.length-1]?.year}</span></div><div className="analysis-chart chart-visual comparison-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={comparisonChartData} margin={{top:18,right:22,left:8,bottom:8}}><CartesianGrid stroke="#29445c" strokeDasharray="3 6" vertical={false}/><XAxis dataKey="year" tick={{fill:'#a3b8cc',fontSize:11}} tickLine={false} axisLine={{stroke:'#3a5871'}} tickMargin={12} minTickGap={22} interval="preserveStartEnd"/><YAxis tickFormatter={value => new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(Number(value))} tick={{fill:'#a3b8cc',fontSize:11}} tickLine={false} axisLine={false} width={66} tickMargin={10} domain={[0,'auto']} allowDecimals={false}/><Tooltip content={<ChartTooltip />} cursor={{stroke:'#9bb4ca',strokeDasharray:'4 4',strokeWidth:1}}/><Legend verticalAlign="bottom" align="center" iconType="circle" iconSize={8} wrapperStyle={{fontSize:'11px',paddingTop:'12px',color:'#c4d4e3'}}/><Line connectNulls={false} type="monotone" dataKey="diseaseA" name={compareNameA} stroke="#43d5c4" strokeWidth={3.5} dot={comparisonChartData.length <= 10 ? {r:3,fill:'#43d5c4',strokeWidth:0} : false} activeDot={{r:7,fill:'#43d5c4',stroke:'#10263b',strokeWidth:3}} isAnimationActive animationDuration={850} animationEasing="ease-out"/><Line connectNulls={false} type="monotone" dataKey="diseaseB" name={compareNameB} stroke="#7aa9ff" strokeWidth={3.5} strokeDasharray="8 5" dot={comparisonChartData.length <= 10 ? {r:3,fill:'#7aa9ff',strokeWidth:0} : false} activeDot={{r:7,fill:'#7aa9ff',stroke:'#10263b',strokeWidth:3}} isAnimationActive animationDuration={1000} animationEasing="ease-out"/></LineChart></ResponsiveContainer></div></div> : <EmptyState title="Sem dados para comparar" text="Não há anos em comum ou registros nacionais para as doenças selecionadas."/>}
              <p className="analysis-disclaimer">A comparação apresenta contagens publicadas por cada fonte. Diferenças de definição, período de notificação e metodologia impedem interpretar os valores como risco relativo entre doenças.</p>
            </>}
          </section>}


          {activeNav === 'Comparações' && <section className="panel analysis-panel state-comparison-panel">
            <div className="panel-heading"><div><span className="panel-kicker">ANÁLISE TERRITORIAL COMPARATIVA</span><h2>Compare dois estados</h2><p>Analise os registros epidemiológicos de dois estados e acompanhe a evolução ao longo dos anos.</p></div></div>
            <div className="analysis-controls state-comparison-controls">
              <label>DOENÇA<select value={activeStateDisease} onChange={e => setStateCompareDisease(e.target.value)}>{stateComparableDiseases.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
              <label>INDICADOR<select value={stateCompareMetric} onChange={e => setStateCompareMetric(e.target.value as 'cases' | 'deaths')}><option value="cases">Casos / registros</option><option value="deaths">Óbitos</option></select></label>
              <label>PRIMEIRO ESTADO<select value={activeStateA} onChange={e => setStateCompareA(e.target.value)}>{stateOptions.map(([uf,name]) => <option key={uf} value={uf}>{name} ({uf})</option>)}</select></label>
              <label>SEGUNDO ESTADO<select value={activeStateB} onChange={e => setStateCompareB(e.target.value)}>{stateOptions.filter(([uf]) => uf !== activeStateA).map(([uf,name]) => <option key={uf} value={uf}>{name} ({uf})</option>)}</select></label>
            </div>
            {!activeStateDisease || stateOptions.length < 2 || !activeStateA || !activeStateB
              ? <EmptyState title="Comparação estadual indisponível" text="Não há registros de pelo menos dois estados para a doença, o indicador e o período selecionados no Supabase."/>
              : <>
                <div className="comparison-kpis">
                  <div className="comparison-kpi"><span>{stateNameA} ({activeStateA})</span><strong>{stateLatestA ? Number(stateLatestA.value).toLocaleString('pt-BR') : '—'}</strong><small>{stateLatestA ? `Último ano disponível: ${stateLatestA.reference_year}` : 'Sem registros no período selecionado'}</small></div>
                  <div className="comparison-kpi"><span>{stateNameB} ({activeStateB})</span><strong>{stateLatestB ? Number(stateLatestB.value).toLocaleString('pt-BR') : '—'}</strong><small>{stateLatestB ? `Último ano disponível: ${stateLatestB.reference_year}` : 'Sem registros no período selecionado'}</small></div>
                </div>
                {stateComparisonChartData.length ? <div className="comparison-chart-shell"><div className="comparison-chart-heading"><div><span className="panel-kicker">COMPARAÇÃO ENTRE ESTADOS</span><h3>Como os registros evoluíram?</h3><p>Valores anuais absolutos · passe o cursor sobre o gráfico para consultar os números.</p></div><span className="chart-period-pill">{stateComparisonChartData[0]?.year}–{stateComparisonChartData[stateComparisonChartData.length-1]?.year}</span></div><div className="analysis-chart chart-visual comparison-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={stateComparisonChartData} margin={{top:18,right:22,left:8,bottom:8}}><CartesianGrid stroke="#29445c" strokeDasharray="3 6" vertical={false}/><XAxis dataKey="year" tick={{fill:'#a3b8cc',fontSize:11}} tickLine={false} axisLine={{stroke:'#3a5871'}} tickMargin={12} minTickGap={22} interval="preserveStartEnd"/><YAxis tickFormatter={value => new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(Number(value))} tick={{fill:'#a3b8cc',fontSize:11}} tickLine={false} axisLine={false} width={66} tickMargin={10} domain={[0,'auto']} allowDecimals={false}/><Tooltip content={<ChartTooltip/>} cursor={{stroke:'#9bb4ca',strokeDasharray:'4 4',strokeWidth:1}}/><Legend verticalAlign="bottom" align="center" iconType="circle" iconSize={8} wrapperStyle={{fontSize:'11px',paddingTop:'12px',color:'#c4d4e3'}}/><Line connectNulls={false} type="monotone" dataKey="stateA" name={stateNameA} stroke="#43d5c4" strokeWidth={3.5} dot={stateComparisonChartData.length <= 10 ? {r:3,fill:'#43d5c4',strokeWidth:0} : false} activeDot={{r:7,fill:'#43d5c4',stroke:'#10263b',strokeWidth:3}} isAnimationActive animationDuration={850} animationEasing="ease-out"/><Line connectNulls={false} type="monotone" dataKey="stateB" name={stateNameB} stroke="#7aa9ff" strokeWidth={3.5} strokeDasharray="8 5" dot={stateComparisonChartData.length <= 10 ? {r:3,fill:'#7aa9ff',strokeWidth:0} : false} activeDot={{r:7,fill:'#7aa9ff',stroke:'#10263b',strokeWidth:3}} isAnimationActive animationDuration={1000} animationEasing="ease-out"/></LineChart></ResponsiveContainer></div></div> : <EmptyState title="Sem dados para comparar" text="Não há registros dos estados selecionados no período escolhido."/>}
                <p className="analysis-disclaimer">A comparação utiliza os valores registrados para cada estado na mesma doença e no mesmo indicador. Os totais são contagens absolutas, não taxas ajustadas pela população. Anos sem registro não são tratados como zero. Os filtros de ano do painel também se aplicam a esta análise.</p>
              </>}
          </section>}

          {activeNav === 'Comparações' && <section className="panel analysis-panel state-comparison-panel municipality-comparison-panel">
            <div className="panel-heading"><div><span className="panel-kicker">ANÁLISE MUNICIPAL COMPARATIVA</span><h2>Compare dois municípios</h2><p>Escolha uma doença e compare os registros de dois municípios usando a mesma série histórica do Supabase.</p></div></div>
            <div className="analysis-controls state-comparison-controls">
              <label>DOENÇA<select value={activeMunicipalityDisease} onChange={e => setMunicipalityCompareDisease(e.target.value)}>{municipalityComparableDiseases.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
              <label>INDICADOR<select value={municipalityCompareMetric} onChange={e => setMunicipalityCompareMetric(e.target.value as 'cases' | 'deaths')}><option value="cases">Casos / registros</option><option value="deaths">Óbitos</option></select></label>
              <label className="municipality-search-field">BUSCAR PRIMEIRO MUNICÍPIO<input className="municipality-search-input" type="search" value={municipalitySearchA} onChange={e => setMunicipalitySearchA(e.target.value)} placeholder="Município, UF ou código IBGE" autoComplete="off"/></label>
              <label>PRIMEIRO MUNICÍPIO<select value={activeMunicipalityA} onChange={e => setMunicipalityCompareA(e.target.value)}>{filteredMunicipalityOptionsA.map(([id,info]) => <option key={id} value={id}>{info.name} ({info.uf})</option>)}</select></label>
              <label className="municipality-search-field">BUSCAR SEGUNDO MUNICÍPIO<input className="municipality-search-input" type="search" value={municipalitySearchB} onChange={e => setMunicipalitySearchB(e.target.value)} placeholder="Município, UF ou código IBGE" autoComplete="off"/></label>
              <label>SEGUNDO MUNICÍPIO<select value={activeMunicipalityB} onChange={e => setMunicipalityCompareB(e.target.value)}>{filteredMunicipalityOptionsB.map(([id,info]) => <option key={id} value={id}>{info.name} ({info.uf})</option>)}</select></label>
            </div>
            {municipalityLoading
              ? <EmptyState title="Carregando dados municipais" text="Preparando a lista de municípios ou consultando o histórico dos dois selecionados."/>
              : municipalityError
              ? <EmptyState title="Falha ao carregar a comparação" text={municipalityError}/>
              : !municipalityAreasLoaded || !activeMunicipalityDisease || municipalityOptions.length < 2 || !activeMunicipalityA || !activeMunicipalityB
              ? <EmptyState title="Comparação municipal indisponível" text="Não foi possível encontrar municípios suficientes com a cobertura disponível para esta comparação."/>
              : <>
                <div className="comparison-kpis">
                  <div className="comparison-kpi"><span>{municipalityNameA}</span><strong>{municipalityLatestA ? Number(municipalityLatestA.value).toLocaleString('pt-BR') : '—'}</strong><small>{municipalityLatestA ? `Último ano disponível: ${municipalityLatestA.reference_year}` : 'Sem registros no período selecionado'}</small></div>
                  <div className="comparison-kpi"><span>{municipalityNameB}</span><strong>{municipalityLatestB ? Number(municipalityLatestB.value).toLocaleString('pt-BR') : '—'}</strong><small>{municipalityLatestB ? `Último ano disponível: ${municipalityLatestB.reference_year}` : 'Sem registros no período selecionado'}</small></div>
                </div>
                {municipalityComparisonChartData.length ? <div className="comparison-chart-shell"><div className="comparison-chart-heading"><div><span className="panel-kicker">COMPARAÇÃO ENTRE MUNICÍPIOS</span><h3>Evolução anual dos registros</h3><p>Os dois municípios usam o mesmo indicador; anos sem registro permanecem sem valor.</p></div><span className="chart-period-pill">{municipalityComparisonChartData[0]?.year}–{municipalityComparisonChartData[municipalityComparisonChartData.length-1]?.year}</span></div><div className="analysis-chart chart-visual comparison-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={municipalityComparisonChartData} margin={{top:18,right:22,left:8,bottom:8}}><CartesianGrid stroke="#29445c" strokeDasharray="3 6" vertical={false}/><XAxis dataKey="year" tick={{fill:'#a3b8cc',fontSize:11}} tickLine={false} axisLine={{stroke:'#3a5871'}} tickMargin={12} minTickGap={22} interval="preserveStartEnd"/><YAxis tickFormatter={value => new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(Number(value))} tick={{fill:'#a3b8cc',fontSize:11}} tickLine={false} axisLine={false} width={66} tickMargin={10} domain={[0,'auto']} allowDecimals={false}/><Tooltip content={<ChartTooltip/>} cursor={{stroke:'#9bb4ca',strokeDasharray:'4 4',strokeWidth:1}}/><Legend verticalAlign="bottom" align="center" iconType="circle" iconSize={8} wrapperStyle={{fontSize:'11px',paddingTop:'12px',color:'#c4d4e3'}}/><Line connectNulls={false} type="monotone" dataKey="municipalityA" name={municipalityNameA} stroke="#43d5c4" strokeWidth={3.5} dot={municipalityComparisonChartData.length <= 10 ? {r:3,fill:'#43d5c4',strokeWidth:0} : false} activeDot={{r:7,fill:'#43d5c4',stroke:'#10263b',strokeWidth:3}} isAnimationActive animationDuration={850} animationEasing="ease-out"/><Line connectNulls={false} type="monotone" dataKey="municipalityB" name={municipalityNameB} stroke="#7aa9ff" strokeWidth={3.5} strokeDasharray="8 5" dot={municipalityComparisonChartData.length <= 10 ? {r:3,fill:'#7aa9ff',strokeWidth:0} : false} activeDot={{r:7,fill:'#7aa9ff',stroke:'#10263b',strokeWidth:3}} isAnimationActive animationDuration={1000} animationEasing="ease-out"/></LineChart></ResponsiveContainer></div></div> : <EmptyState title="Sem dados para comparar" text="Não há registros dos municípios selecionados no período escolhido."/>}
                <p className="analysis-disclaimer">A comparação utiliza contagens absolutas publicadas para cada município, não taxas ajustadas pela população. A cobertura municipal varia conforme doença, indicador e ano; ausência de registro não significa zero casos. O filtro de ano do painel também se aplica a esta análise.</p>
              </>}
          </section>}

          {activeNav === 'Fontes e metodologia' && <section id="section-methodology" className="panel analysis-panel source-methodology">
            <div className="panel-heading"><div><span className="panel-kicker">TRANSPARÊNCIA DOS DADOS</span><h2>Fontes e metodologia</h2><p>Cada indicador terá origem, definição, período de referência e status de atualização.</p></div></div>
            <div className="source-methodology-intro">Os dados são apresentados conforme a definição de cada sistema oficial. Notificações, casos prováveis, resultados positivos e hospitalizações não são medidas equivalentes e não devem ser somados entre doenças.</div>
            <div className="source-methodology-list">
              {diseases.map(d => {
                const diseaseRows = records.filter(r => r.disease_id === d.id)
                const yearsAvailable = diseaseRows.map(r => r.reference_year)
                const latest = [...diseaseRows].sort((a,b) => b.reference_year-a.reference_year)[0]
                const details: Record<string,{origin:string;definition:string}> = {
                  dengue:{origin:'SINAN — Ministério da Saúde',definition:'Casos prováveis registrados na vigilância epidemiológica.'},
                  chikungunya:{origin:'SINAN — base CHIKBR / DATASUS',definition:'Notificações não descartadas; não representam exclusivamente casos confirmados nem pessoas únicas.'},
                  zika:{origin:'SINAN — Ministério da Saúde',definition:'Registros de vigilância epidemiológica conforme a classificação publicada.'},
                  malaria:{origin:'SIVEP-Malária — Ministério da Saúde',definition:'Notificações positivas no sistema; podem representar exames/notificações, não necessariamente pessoas únicas.'},
                  'covid-19':{origin:'SIVEP-Gripe — Ministério da Saúde',definition:'Hospitalizações por Síndrome Respiratória Aguda Grave (SRAG) associadas à COVID-19.'},
                  influenza:{origin:'SIVEP-Gripe — Ministério da Saúde',definition:'Hospitalizações por SRAG associadas à influenza.'},
                  tuberculose:{origin:'SINAN — Ministério da Saúde',definition:'Registros de tuberculose conforme a definição da vigilância nacional.'},
                  hanseniase:{origin:'SINAN / Ministério da Saúde',definition:'Casos novos, conforme a definição epidemiológica adotada.'},
                  'febre-amarela':{origin:'Ministério da Saúde — vigilância epidemiológica',definition:'Registros conforme a classificação oficial disponível.'}
                }
                const detail = details[d.slug] ?? {origin:'Fonte oficial do Ministério da Saúde',definition:d.description || 'Indicador conforme a definição publicada pela fonte oficial.'}
                const period = yearsAvailable.length ? String(Math.min(...yearsAvailable)) + '–' + String(Math.max(...yearsAvailable)) : 'Sem série importada'
                const status = !latest ? 'Aguardando dados' : latest.data_status === 'preliminary' ? 'Preliminar · ' + latest.reference_year : 'Dados disponíveis até ' + latest.reference_year
                return <article className="source-methodology-card" key={d.id}>
                  <div className="source-methodology-title"><h3>{d.name}</h3><span className={latest?.data_status === 'preliminary' ? 'source-status preliminary' : latest ? 'source-status available' : 'source-status pending'}>{status}</span></div>
                  <dl><div><dt>Origem</dt><dd>{detail.origin}</dd></div><div><dt>Definição do indicador</dt><dd>{detail.definition}</dd></div><div><dt>Período de referência</dt><dd>{period}</dd></div><div><dt>Status de atualização</dt><dd>{status}{latest?.updated_at_source ? ' · Fonte atualizada em ' + new Date(latest.updated_at_source + 'T00:00:00').toLocaleDateString('pt-BR') : ''}</dd></div></dl>
                </article>
              })}
            </div>
            <p className="analysis-disclaimer">A disponibilidade varia por doença, localidade e ano. Períodos sem registros não devem ser interpretados automaticamente como ausência de casos. Consulte a fonte oficial para detalhes, revisões e limitações de cada base.</p>
          </section>}

          {activeNav === 'Análise regional' && <section id="section-regional" className="panel analysis-panel">
            <div className="panel-heading"><div><span className="panel-kicker">DISTRIBUIÇÃO REGIONAL</span><h2>Como os registros se distribuem pelo Brasil?</h2><p>Agregação das unidades federativas com dados disponíveis — {regionalYear ?? 'sem ano disponível'}.</p></div></div>
            <div className="analysis-controls">
              <label>DOENÇA<select value={selectedDisease} onChange={e => setSelectedDisease(e.target.value)}><option value="all">Selecione uma doença</option>{diseases.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
              <label>INDICADOR<select value={selectedMetric} onChange={e => setSelectedMetric(e.target.value as 'cases' | 'deaths')}><option value="cases">Casos / registros</option><option value="deaths">Óbitos</option></select></label>
              <label>ANO<select value={selectedYear} onChange={e => setSelectedYear(e.target.value)}><option value="all">Último disponível</option>{years.map(y => <option key={y} value={y}>{y}</option>)}</select></label>
            </div>
            {regionalRows.length === 0 ? <EmptyState title="Não há dados estaduais para esta seleção" text="A análise regional só é exibida quando existem registros por unidade federativa. No momento, a cobertura estadual está disponível para dengue, chikungunya e zika."/> : <>
              <div className="regional-summary"><strong>{regionalTotal.toLocaleString('pt-BR')}</strong><span>registros somados nas UFs disponíveis em {regionalYear}</span><small>{new Set(regionalRows.map(r => getArea(r)?.state_uf)).size} de 27 unidades federativas com dados</small></div>
              <div className="regional-bars">{regionalData.map(item => <div className="regional-row" key={item.region}><div className="regional-label"><b>{item.region}</b><span>{item.states} UFs</span><strong>{item.value ? item.value.toLocaleString('pt-BR') : '—'}</strong></div><div className="regional-track"><i style={{width:`${item.value / regionalMax * 100}%`}}/></div></div>)}</div>
              <p className="analysis-disclaimer">Os totais regionais somam somente registros estaduais disponíveis. Não representam estimativas populacionais nem permitem comparação de incidência sem denominadores demográficos.</p>
            </>}
          </section>}

          {activeNav !== 'Ficha da doença' && <section className="bottom-grid">
            <div className="panel bottom-card"><div className="bottom-icon"><Globe2 size={19}/></div><div><b>Visão territorial</b><p>Os dados estaduais já estão integrados. O mapa estadual e os limites municipais interativos já estão disponíveis. A camada epidemiológica municipal será ativada conforme a entrada de dados oficiais nesse nível.</p><span className="coming-soon">EM PREPARAÇÃO</span></div></div>
            <button className="panel bottom-card" onClick={() => setActiveNav("Fontes e metodologia")}><div className="bottom-icon"><FileText size={19}/></div><div><b>Fontes e metodologia</b><p>Cada indicador terá origem, definição, período de referência e status de atualização.</p><span className="coming-soon">CONSULTAR DOCUMENTAÇÃO →</span></div></button>
          </section>}          <footer><span>© 2026 Saúde em Dados</span><span>Informação epidemiológica com transparência e responsabilidade.</span></footer>
          <section className="accessibility-panel-wrap" aria-label="Ferramentas de acessibilidade">
            {accessibilityOpen && <div className="accessibility-panel" id="accessibility-panel" role="dialog" aria-modal="false" aria-labelledby="accessibility-title">
              <div className="accessibility-panel-heading">
                <div><span className="panel-kicker">PERSONALIZE SUA EXPERIÊNCIA</span><h2 id="accessibility-title">Acessibilidade</h2></div>
                <button className="accessibility-close" onClick={() => setAccessibilityOpen(false)} aria-label="Fechar painel de acessibilidade"><X size={18}/></button>
              </div>
              <p className="accessibility-description">Ajustes visuais aplicados somente neste navegador e salvos para sua próxima visita.</p>
              <div className="accessibility-options">
                <button type="button" aria-pressed={largeText} onClick={() => setLargeText(v => !v)}><span><b>Texto ampliado</b><small>Aumenta o tamanho geral da interface</small></span><i>{largeText ? 'Ativado' : 'Desativado'}</i></button>
                <button type="button" aria-pressed={highContrast} onClick={() => setHighContrast(v => !v)}><span><b>Alto contraste</b><small>Reforça bordas e contraste dos textos</small></span><i>{highContrast ? 'Ativado' : 'Desativado'}</i></button>
                <button type="button" aria-pressed={grayscale} onClick={() => setGrayscale(v => !v)}><span><b>Escala de cinza</b><small>Remove as cores da página</small></span><i>{grayscale ? 'Ativado' : 'Desativado'}</i></button>
                <button type="button" aria-pressed={readableFont} onClick={() => setReadableFont(v => !v)}><span><b>Fonte de leitura</b><small>Usa uma fonte sem serifa mais simples</small></span><i>{readableFont ? 'Ativado' : 'Desativado'}</i></button>
                <button type="button" aria-pressed={reducedMotion} onClick={() => setReducedMotion(v => !v)}><span><b>Reduzir animações</b><small>Desativa movimentos e transições decorativas</small></span><i>{reducedMotion ? 'Ativado' : 'Desativado'}</i></button>
              </div>
              <button className="accessibility-reset" type="button" onClick={() => { setLargeText(false); setHighContrast(false); setGrayscale(false); setReadableFont(false); setReducedMotion(false) }}><RotateCcw size={15}/> Restaurar padrão</button>
              <p className="accessibility-help">Dica: use Tab para navegar, Enter ou Espaço para ativar controles e Shift + Tab para voltar.</p>
            </div>}
            <button className="accessibility-trigger" type="button" aria-label="Abrir ferramentas de acessibilidade" aria-expanded={accessibilityOpen} aria-controls="accessibility-panel" onClick={() => setAccessibilityOpen(v => !v)}>
              {accessibilityOpen ? <X size={22}/> : <Accessibility size={23}/>}<span>Acessibilidade</span>
            </button>
          </section>
        </div>
      </main>
    </div>
  )
}


type MunicipalFeature = { properties?: Record<string, unknown>; geometry: { type: string; coordinates: any } }
function MunicipalityExplorer({ stateUf, diseaseId, year, metric, records, diseases, onSelectState }: { stateUf:string; diseaseId:string; year:string; metric:string; records:RecordRow[]; diseases:Disease[]; onSelectState:(uf:string)=>void }) {
  const [features,setFeatures] = useState<MunicipalFeature[]>([])
  const [municipalRecords,setMunicipalRecords] = useState<RecordRow[]>([])
  const [loadingMunicipal,setLoadingMunicipal] = useState(false)
  const [loadingMap,setLoadingMap] = useState(false)
  const [error,setError] = useState('')
  const [selected,setSelected] = useState('')
  const [search,setSearch] = useState('')
  useEffect(() => {
    let live = true
    setFeatures([]); setSelected(''); setError('')
    if (!stateUf) return () => { live = false }
    setLoadingMap(true)
    fetch('https://cdn.jsdelivr.net/gh/henriquemalvar/br-geojson@main/dist/municipios/' + stateUf + '.geojson')
      .then(r => { if (!r.ok) throw new Error('Falha ao carregar a malha municipal.'); return r.json() })
      .then(data => { if (live) setFeatures(data.features || []) })
      .catch(e => { if (live) setError(e.message || 'Erro ao carregar o mapa.') })
      .finally(() => { if (live) setLoadingMap(false) })
    return () => { live = false }
  },[stateUf])
  useEffect(() => {
    let live = true
    setMunicipalRecords([])
    if (!stateUf || !diseaseId || !supabase) return () => { live = false }
    const client = supabase
    async function loadMunicipalRecords() {
      setLoadingMunicipal(true)
      let lastId = 0
      const collected: RecordRow[] = []
      while (live) {
        const { data, error: queryError } = await client
          .from('epidemiological_records')
          .select('id, disease_id, geographic_area_id, reference_year, reference_period, metric, value, data_status, updated_at_source, geographic_areas!inner(ibge_code, name, state_uf, area_type)')
          .eq('geographic_areas.area_type', 'municipality')
          .eq('geographic_areas.state_uf', stateUf)
          .eq('disease_id', diseaseId)
          .eq('metric', metric)
          .gt('id', lastId)
          .order('id')
          .limit(1000)
        if (queryError) {
          if (live) setError(queryError.message)
          break
        }
        const page = (data ?? []) as RecordRow[]
        collected.push(...page)
        if (page.length < 1000) break
        lastId = page[page.length - 1].id
      }
      if (live) {
        setMunicipalRecords(collected)
        setLoadingMunicipal(false)
      }
    }
    loadMunicipalRecords().catch(e => {
      if (live) {
        setError(e instanceof Error ? e.message : 'Falha ao consultar os dados municipais.')
        setLoadingMunicipal(false)
      }
    })
    return () => { live = false }
  }, [stateUf, diseaseId, metric])
  const places = useMemo(() => features.map(f => {
    const p=f.properties || {}
    return { f, code:String(p.cd_geocmu || p.CD_GEOCMU || p.codigo_ibge || p.id || ''), name:String(p.nome || p.NM_MUNICIP || p.name || p.NM_MUN || 'Município') }
  }).filter(x => x.code).sort((a,b) => a.name.localeCompare(b.name,'pt-BR')),[features])
  const visible = places.filter(p => p.name.toLowerCase().includes(search.toLowerCase()))
  const picked = places.find(p => p.code === selected)
  const diseaseName = diseases.find(d => d.id === diseaseId)?.name || 'Doença selecionada'
  const municipalRows = useMemo(() => municipalRecords.filter(r =>
    r.disease_id === diseaseId && r.metric === metric &&
    (year === 'all' || String(r.reference_year) === year)
  ), [municipalRecords,diseaseId,metric,year])
  const municipalMapYear = year === 'all'
    ? (municipalRows.length ? Math.max(...municipalRows.map(r => r.reference_year)) : null)
    : Number(year)
  const municipalMapRows = municipalMapYear === null ? [] : municipalRows.filter(r => r.reference_year === municipalMapYear)
  const municipalValueByCode = useMemo(() => new Map(municipalMapRows.map(r => [getArea(r)?.ibge_code ?? '', Number(r.value)])), [municipalMapRows])
  const municipalMax = Math.max(1,...Array.from(municipalValueByCode.values()))
  const epi = municipalRecords.filter(r => getArea(r)?.ibge_code === selected && (year === 'all' || String(r.reference_year) === year)).sort((a,b) => b.reference_year-a.reference_year)[0]
  const coverage = new Set(municipalRecords.map(r => getArea(r)?.ibge_code)).size
  const bounds = useMemo(() => {
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
    features.forEach(f => {
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
      polys.forEach((poly:any) => poly.forEach((ring:number[][]) => ring.forEach(pt => {minX=Math.min(minX,pt[0]);minY=Math.min(minY,pt[1]);maxX=Math.max(maxX,pt[0]);maxY=Math.max(maxY,pt[1])})))
    })
    return Number.isFinite(minX) ? [minX,minY,maxX,maxY] : null
  },[features])
  const path = (f:MunicipalFeature) => {
    if (!bounds) return ''
    const b=bounds as number[], w=Math.max(b[2]-b[0],0.0001), h=Math.max(b[3]-b[1],0.0001)
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    return polys.map((poly:any) => poly.map((ring:number[][]) => ring.map((pt,i) => {
      const x=18+(pt[0]-b[0])/w*964, y=18+(b[3]-pt[1])/h*664
      return (i?'L':'M')+x.toFixed(2)+','+y.toFixed(2)
    }).join(' ')+' Z').join(' ')).join(' ')
  }
  return <section className="panel analysis-panel municipal-explorer">
    <div className="panel-heading"><div><span className="panel-kicker">MALHA MUNICIPAL · IBGE</span><h2>Explore os municípios brasileiros</h2><p>Selecione uma UF para visualizar seus limites e consultar a cobertura epidemiológica.</p></div></div>
    <div className="municipal-controls">
      <label>ESTADO<select value={stateUf} onChange={e=>onSelectState(e.target.value)}><option value="">Selecione</option>{Object.keys(ufToIbge).sort().map(uf=><option key={uf}>{uf}</option>)}</select></label>
      <label>BUSCAR MUNICÍPIO<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nome do município..." disabled={!stateUf}/></label>
      <label>MUNICÍPIO<select value={selected} onChange={e=>setSelected(e.target.value)} disabled={!stateUf}><option value="">Selecione no mapa ou lista</option>{visible.map(p=><option key={p.code} value={p.code}>{p.name}</option>)}</select></label>
    </div>
    {!stateUf ? <EmptyState title="Escolha um estado" text="O mapa municipal é carregado por UF para manter a navegação leve."/> : loadingMap ? <EmptyState title="Carregando municípios" text={'Buscando os limites geográficos de '+stateUf+'.'}/> : error ? <EmptyState title="Mapa indisponível" text={error}/> :
    <div className="municipal-layout">
      <div className="municipal-map-wrap">
        <div className="municipal-map-caption"><span>{places.length.toLocaleString('pt-BR')} municípios mapeados em {stateUf}</span><small>{municipalMapYear ? `Casos prováveis · ${municipalMapYear}` : 'Sem série municipal importada'}</small></div>
        {bounds && <svg className="municipal-svg" viewBox="0 0 1000 700" role="group" aria-label={'Mapa municipal de '+stateUf}>{places.map(p=>{
          const value=municipalValueByCode.get(p.code)
          const opacity=value === undefined ? 0.16 : 0.28 + (value/municipalMax)*0.72
          return <path key={p.code} d={path(p.f)} className={'municipal-shape '+(selected===p.code?'selected':'')+(value!==undefined?' has-data':'')} style={value!==undefined?{fill:`rgba(39,169,158,${opacity})`}:undefined} onClick={()=>setSelected(p.code)} role="button" tabIndex={0} aria-label={p.name} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(p.code)}}}><title>{p.name}{value!==undefined?` · ${value.toLocaleString('pt-BR')} casos em ${municipalMapYear}`:' · Sem dado municipal para o período'}</title></path>
        })}</svg>}
        {loadingMunicipal && <p className="map-attribution">Carregando registros epidemiológicos de {stateUf}...</p>}
        <div className="municipal-map-legend"><span><i className="map-no-data"/> Sem dado</span><span><i className="map-with-data"/> Menor volume</span><span><i className="map-high-data"/> Maior volume</span></div>
        <p className="map-attribution">Malha geográfica derivada do IBGE · projeto br-geojson · licença CC0 1.0. Dados epidemiológicos: SINAN/Ministério da Saúde.</p>
      </div>
      <aside className="municipal-detail"><span className="map-detail-kicker">DETALHE MUNICIPAL</span>
        {picked ? <><h3>{picked.name}</h3><small>Código IBGE: {picked.code} · {stateUf}</small><strong>{epi ? Number(epi.value).toLocaleString('pt-BR') : '—'}</strong><span className="municipal-metric">{epi ? diseaseName+' · '+metric+' · '+epi.reference_year : 'Sem registro epidemiológico municipal importado'}</span></> : <p>Selecione um município no mapa ou na lista para ver seus detalhes.</p>}
        <div className="municipal-coverage"><b>{coverage.toLocaleString('pt-BR')}</b><span>municípios com registros na seleção atual</span></div>
        <p className="municipal-disclaimer">{coverage > 0 ? `Cobertura municipal disponível para ${diseaseName}. O mapa representa casos absolutos por município de residência, não incidência populacional.` : `Ainda não há série epidemiológica municipal importada para ${diseaseName}. A malha geográfica é exibida sem atribuir valores fictícios às cidades.`} Os totais municipais não devem ser somados aos totais estaduais ou nacionais já existentes, pois pertencem a níveis geográficos e processos de agregação distintos.</p>
      </aside>
    </div>}
  </section>
}


function downloadDataset(rows: RecordRow[], diseases: Disease[], format: 'csv' | 'xls') {
  const headers = ['Doença','Código IBGE','Localidade','UF','Ano','Período','Indicador','Valor','Status','Atualização da fonte']
  const values = rows.map(r => {
    const area = getArea(r)
    return [diseases.find(d => d.id === r.disease_id)?.name ?? '', area?.ibge_code ?? '', area?.name ?? '', area?.state_uf ?? '', r.reference_year, r.reference_period ?? '', r.metric, Number(r.value), r.data_status, r.updated_at_source ?? '']
  })
  let content = ''
  let mime = ''
  if (format === 'csv') {
    const quote = (v: unknown) => '"' + String(v ?? '').replace(/"/g, '""') + '"'
    content = '\uFEFF' + [headers, ...values].map(row => row.map(quote).join(';')).join('\r\n')
    mime = 'text/csv;charset=utf-8;'
  } else {
    const xml = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const cell = (v: unknown) => '<Cell><Data ss:Type="' + (typeof v === 'number' ? 'Number' : 'String') + '">' + xml(v) + '</Data></Cell>'
    const table = [headers, ...values].map(row => '<Row>' + row.map(cell).join('') + '</Row>').join('')
    content = '<?xml version="1.0" encoding="UTF-8"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Dados"><Table>' + table + '</Table></Worksheet></Workbook>'
    mime = 'application/vnd.ms-excel;charset=utf-8;'
  }
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'dadossaude-brasil.' + format
  a.click()
  URL.revokeObjectURL(url)
}



function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: Array<{ name?: string; value?: number | string; color?: string }>; label?: string | number }) {
  if (!active || !payload?.length) return null
  return <div className="chart-tooltip">
    <span className="chart-tooltip-year">ANO {label}</span>
    {payload.filter(item => item.value !== null && item.value !== undefined).map((item,index) => <div className="chart-tooltip-row" key={index}><i style={{background:item.color || '#43d5c4'}}/><span>{item.name || 'Registros'}</span><strong>{Number(item.value).toLocaleString('pt-BR')}</strong></div>)}
  </div>
}

function DiseaseSheet({ disease, records, selectedYear, selectedArea, metric, casesLabel, onBack }: { disease: Disease | null; records: RecordRow[]; selectedYear: string; selectedArea: string; metric: string; casesLabel: string; onBack: () => void }) {
  if (!disease) return null
  const selected = records.filter(r => (selectedYear === 'all' || String(r.reference_year) === selectedYear) && (selectedArea === 'BR' || getArea(r)?.ibge_code === selectedArea))
  const national = selected.filter(r => getArea(r)?.area_type === 'country' && getArea(r)?.ibge_code === 'BR' && r.metric === metric)
  const states = selected.filter(r => getArea(r)?.area_type === 'state' && r.metric === metric)
  const mapYear = selectedYear === 'all' ? (states.length ? Math.max(...states.map(r => r.reference_year)) : null) : Number(selectedYear)
  const mapRows = mapYear === null ? [] : states.filter(r => r.reference_year === mapYear)
  const values = new Map(mapRows.map(r => [getArea(r)?.state_uf ?? '', Number(r.value)]))
  const max = Math.max(1, ...Array.from(values.values()))
  const byYear = Array.from(new Set(national.map(r => r.reference_year))).sort((a,b) => a-b).map(year => ({ year, value: national.filter(r => r.reference_year === year).reduce((sum,r) => sum + Number(r.value),0) }))
  const total = selected.filter(r => r.metric === metric).reduce((sum,r) => sum + Number(r.value),0)
  const source: Record<string,string> = {
    dengue:'SINAN / Ministério da Saúde — casos prováveis.',
    chikungunya:'SINAN / DATASUS — notificações não descartadas; não equivalem necessariamente a casos confirmados ou pessoas únicas.',
    zika:'SINAN / Ministério da Saúde — registros conforme classificação da vigilância.',
    malaria:'SIVEP-Malária — notificações positivas, que podem não corresponder a pessoas únicas.',
    'covid-19':'SIVEP-Gripe — hospitalizações por SRAG associadas à COVID-19.',
    influenza:'SIVEP-Gripe — hospitalizações por SRAG associadas à influenza.',
    tuberculose:'SINAN — registros conforme a definição da vigilância nacional.',
    hanseniase:'SINAN / Ministério da Saúde — casos novos conforme a definição epidemiológica adotada.',
    'febre-amarela':'Ministério da Saúde — registros conforme a classificação oficial disponível.'
  }
  return <section id="section-disease-detail" className="panel analysis-panel disease-detail-page">
    <button className="text-link" onClick={onBack}>← Voltar ao catálogo de doenças</button>
    <div className="panel-heading"><div><span className="panel-kicker">FICHA EPIDEMIOLÓGICA INDIVIDUAL</span><h2>{disease.name}</h2><p>{disease.description || 'Indicadores epidemiológicos conforme os registros disponíveis nas fontes oficiais.'}</p></div></div>
    <div className="disease-detail-stats">
      <div><span>REGISTROS NA SELEÇÃO</span><strong>{selected.length.toLocaleString('pt-BR')}</strong></div>
      <div><span>PRIMEIRO ANO</span><strong>{selected.length ? Math.min(...selected.map(r=>r.reference_year)) : '—'}</strong></div>
      <div><span>ÚLTIMO ANO</span><strong>{selected.length ? Math.max(...selected.map(r=>r.reference_year)) : '—'}</strong></div>
      <div><span>STATUS</span><strong>{selected.some(r=>r.data_status==='preliminary')?'Preliminar':selected.length?'Disponível':'Sem dados'}</strong></div>
    </div>
    <div className="panel-heading"><div><span className="panel-kicker">EVOLUÇÃO HISTÓRICA</span><h2>{metric === 'cases' ? casesLabel : 'Óbitos registrados'} por ano</h2><p>Série nacional disponível conforme filtros ativos.</p></div></div>
    {byYear.length ? <div className="analysis-chart chart-visual"><ResponsiveContainer width="100%" height="100%"><LineChart data={byYear} margin={{top:18,right:18,left:4,bottom:6}}><CartesianGrid stroke="#25435b" strokeDasharray="3 6" vertical={false}/><XAxis dataKey="year" tick={{fill:'#91a9c1',fontSize:11}} tickLine={false} axisLine={{stroke:'#35536c'}} tickMargin={10} minTickGap={18}/><YAxis tickFormatter={value=>new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1}).format(Number(value))} tick={{fill:'#91a9c1',fontSize:10}} tickLine={false} axisLine={false} width={58} tickMargin={8}/><Tooltip content={<ChartTooltip />} cursor={{stroke:'#5a7b95',strokeDasharray:'4 4'}}/><Line type="monotone" dataKey="value" name={metric === 'cases' ? casesLabel : 'Óbitos registrados'} stroke="#43d5c4" strokeWidth={3} dot={false} activeDot={{r:6,fill:'#43d5c4',stroke:'#10263b',strokeWidth:3}} animationDuration={850}/></LineChart></ResponsiveContainer></div> : <EmptyState title="Sem série nacional para esta seleção" text="Não há registros nacionais para o indicador e período escolhidos."/>}
    <div className="panel-heading disease-detail-subheading"><div><span className="panel-kicker">DISTRIBUIÇÃO TERRITORIAL</span><h2>Mapa por unidade federativa</h2><p>{mapYear ? 'Registros estaduais em ' + mapYear : 'Sem registros estaduais para a seleção.'}</p></div></div>
    {mapRows.length ? <div className="disease-detail-map"><svg viewBox={brazilMap.viewBox} role="img" aria-label={'Mapa de registros de '+disease.name}>{brazilMap.locations.map(loc=>{const uf=loc.id.toUpperCase();const v=values.get(uf);const opacity=v===undefined?0.12:0.25+0.75*v/max;return <path key={uf} d={loc.path} fill={v===undefined?'#23384b':'rgba(53,213,196,'+opacity+')'} stroke="#7895a9" strokeWidth="1"><title>{loc.name+': '+(v===undefined?'sem dado':v.toLocaleString('pt-BR'))}</title></path>})}</svg><div className="disease-state-grid">{brazilMap.locations.map(loc=><div key={loc.id}><span>{loc.id.toUpperCase()}</span><strong>{values.has(loc.id.toUpperCase())?values.get(loc.id.toUpperCase())!.toLocaleString('pt-BR'):'—'}</strong></div>)}</div></div> : <EmptyState title="Mapa estadual indisponível" text="Esta doença ainda não possui registros por UF para o indicador e período selecionados."/>}
    <div className="panel-heading disease-detail-subheading"><div><span className="panel-kicker">FONTES E METODOLOGIA</span><h2>Origem e interpretação</h2></div></div>
    <p className="analysis-disclaimer">{source[disease.slug] || 'Fonte oficial de vigilância epidemiológica. Consulte a documentação da base para detalhes do indicador.'} Os dados seguem a definição da fonte. Períodos sem registros não significam necessariamente ausência da doença.</p>
    <div className="disease-detail-actions"><span>Os níveis nacional e estadual são apresentados separadamente; seus valores não devem ser somados entre si.</span></div>
  </section>
}

function MetricCard({ label, value, icon: Icon, tone, foot }: { label: string; value: string; icon: typeof Activity; tone: string; foot: string }) {
  return <div className="metric-card"><div className="metric-top"><span>{label}</span><div className={`metric-icon ${tone}`}><Icon size={18}/></div></div><strong>{value}</strong><small>{foot}</small></div>
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><div className="empty-icon"><BarChart3 size={24}/></div><b>{title}</b><p>{text}</p></div>
}

export default App