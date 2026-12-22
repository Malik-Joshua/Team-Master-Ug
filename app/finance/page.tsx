'use client'

import { useEffect, useState, useCallback } from 'react'
import { toast } from '@/lib/toast'
import Layout from '@/components/Layout'
import StatCard from '@/components/StatCard'
import { DollarSign, TrendingUp, TrendingDown, Plus, Filter, Calendar, Download, FileText, Send, X, CheckCircle, XCircle, Trash2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import RefreshButton from '@/components/RefreshButton'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js'
import { Bar } from 'react-chartjs-2'

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend
)

interface Transaction {
  id: string
  type: 'revenue' | 'expense'
  category: string
  amount: number
  date: string
  description: string  // Changed from notes to description to match database
  createdBy: string
}

interface Budget {
  id: string
  event_name: string
  event_type: string
  event_date: string
  event_end_date?: string
  description: string
  total_amount: number
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  created_by: string
  approved_by?: string
  rejection_reason?: string
  items?: any[]
}

// Human-readable label for each budget Type — used both for the category tag
// saved on card-based expense items and anywhere a type needs to read nicely.
const EVENT_TYPE_LABELS: Record<string, string> = {
  game_day: 'Game Day',
  training_session: 'Training Session',
  gathering: 'Gathering',
  event: 'Event',
  salaries: 'Salaries',
  medical_stock: 'Medical Stock',
  equipment_stocks: 'Equipment/Stocks',
  other: 'Other',
}

// Suggested expense cards per budget Type — the finance admin just fills in a
// price for whichever apply, and can always add a custom card for anything
// not listed. An empty array means no suggestions: the type is complex/varied
// enough (Medical Stock) or open-ended (Other) that every item should be
// added by hand instead of picked from a preset list.
//
// Equipment/Stocks is deliberately absent — it keeps the older, more detailed
// free-form item list (name, category, quantity, unit price, notes) instead
// of these simple price-only cards, since stock lines often need that detail.
const EXPENSE_TEMPLATES_BY_TYPE: Record<string, string[]> = {
  game_day: ['Travelling', 'Welfare', 'Accommodation', 'Pitch Preparation', 'Medical Supplies', 'Player Allowances', 'Staff Allowances', 'Venue'],
  training_session: ['Player Allowances', 'Staff Allowances'],
  salaries: ['Player Salaries', 'Staff Salaries'],
  event: ['Venue'],
  gathering: ['Venue'],
  medical_stock: [],
  other: [],
}

export default function FinancePage() {
  const [user, setUser] = useState<any>(null)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [budgets, setBudgets] = useState<Budget[]>([])
  const [loading, setLoading] = useState(true)
  const [showRevenueModal, setShowRevenueModal] = useState(false)
  const [showExpenseModal, setShowExpenseModal] = useState(false)
  const [showBudgetModal, setShowBudgetModal] = useState(false)
  const [filterType, setFilterType] = useState<'all' | 'revenue' | 'expense'>('all')
  const [filterDateFrom, setFilterDateFrom] = useState('')
  const [filterDateTo, setFilterDateTo] = useState('')
  // Per-user dismissed budget-request cards (localStorage), so the list can be
  // cleared when it gets crowded without touching the underlying requests.
  const [dismissedBudgets, setDismissedBudgets] = useState<Set<string>>(new Set())
  const [showDismissedBudgets, setShowDismissedBudgets] = useState(false)
  const [revenueForm, setRevenueForm] = useState({
    type: '',
    amount: '',
    date: '',
    notes: '',
  })
  const [expenseForm, setExpenseForm] = useState({
    type: '',
    amount: '',
    date: '',
    notes: '',
    budget_id: '',
  })
  const [budgetForm, setBudgetForm] = useState({
    event_name: '',
    event_type: 'game_day',
    event_date: '',
    event_end_date: '',
    description: '',
    total_amount: '',
    items: [{ item_name: '', category: '', quantity: '1', unit_price: '', total_amount: '', notes: '' }],
  })
  // Most budget Types use predefined expense cards instead of the generic
  // free-form item list (see EXPENSE_TEMPLATES_BY_TYPE): each card is just an
  // estimated price, plus the ability to add a custom card for anything
  // missing. Keyed by item name, so switching Type never mixes up prices
  // between types with same-named cards (each is reset — see
  // handleEventTypeChange below).
  const [cardPrices, setCardPrices] = useState<Record<string, string>>({})
  const [customCardItems, setCustomCardItems] = useState<{ id: string; name: string; price: string }[]>([])
  const [showAddCardItem, setShowAddCardItem] = useState(false)
  const [newCardItemName, setNewCardItemName] = useState('')
  const [newCardItemPrice, setNewCardItemPrice] = useState('')
  const [savingBudget, setSavingBudget] = useState(false)
  const [showAttendanceView, setShowAttendanceView] = useState(false)
  const [trainingSessions, setTrainingSessions] = useState<any[]>([])
  const [matches, setMatches] = useState<any[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState<string>('')
  const [selectedMatchId, setSelectedMatchId] = useState<string>('')
  const [sessionAttendance, setSessionAttendance] = useState<any>(null)
  const [matchAttendance, setMatchAttendance] = useState<any>(null)
  const [loadingAttendance, setLoadingAttendance] = useState(false)

  const loadData = useCallback(async () => {
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      
      if (!authUser) {
            setLoading(false)
            return
      }

      if (authUser) {
        const { data: profile } = await supabase.from('user_profiles').select('*').eq('user_id', authUser.id).single()
        if (profile) {
          setUser(profile)
          try {
            const raw = localStorage.getItem(`dismissed_budgets_${authUser.id}`)
            if (raw) setDismissedBudgets(new Set(JSON.parse(raw)))
          } catch {}
          const { data: transactionsData } = await supabase
            .from('financial_transactions')
            .select('id, type, category, amount, transaction_date, description, created_by')
            .order('transaction_date', { ascending: false })
          if (transactionsData) {
            // Map database fields to Transaction interface
            const mappedTransactions = transactionsData.map((t: any) => ({
              id: t.id,
              type: t.type,
              category: t.category,
              amount: parseFloat(t.amount),
              date: t.transaction_date,
              description: t.description || '', // Use description field from database
              createdBy: t.created_by || '',
            }))
            setTransactions(mappedTransactions as Transaction[])
          }
          
          // If finance_admin, load training sessions and matches for attendance viewing
          if (profile.role === 'finance_admin') {
            const { data: sessionsData } = await supabase
              .from('training_sessions')
              .select('id, session_date, session_time, description, location')
              .order('session_date', { ascending: false })
              .limit(50)
            
            if (sessionsData) {
              setTrainingSessions(sessionsData)
            }
            
            const { data: matchesData } = await supabase
              .from('matches')
              .select('id, match_date, opponent, venue, tournament_type')
              .order('match_date', { ascending: false })
              .limit(50)
            
            if (matchesData) {
              setMatches(matchesData)
            }
          }
          
          if (profile.role === 'finance_admin' || profile.role === 'admin') {
            try {
              const { db } = await import('@/lib/db-helpers')
              const budgetsData = await db.getBudgets(authUser.id, profile.role)
              setBudgets(budgetsData as Budget[])
            } catch (error) {
              console.error('Error loading budgets:', error)
            }
          }
        }
      }
      setLoading(false)
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const formatCurrency = (amount: number) => {
    if (amount >= 1000000) {
      return `UGX ${(amount / 1000000).toFixed(1)}M`
    }
    return `UGX ${amount.toLocaleString()}`
  }

  const handleExportTransactions = () => {
    if (filteredTransactions.length === 0) {
      toast('No transactions to export with the current filters.')
      return
    }
    const escape = (v: any) => {
      const s = v === null || v === undefined ? '' : String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const headers = ['Date', 'Type', 'Category', 'Description', 'Amount (UGX)', 'Created By']
    const rows = filteredTransactions.map(t => [t.date, t.type, t.category, t.description, t.amount, t.createdBy])
    const csv = [headers, ...rows].map(r => r.map(escape).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `transactions-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const handleAddRevenue = async () => {
    try {
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      if (!authUser) {
        toast('Please log in to add revenue')
        return
      }

      const { error } = await supabase.from('financial_transactions').insert({
        transaction_date: revenueForm.date || new Date().toISOString().split('T')[0],
        type: 'revenue',
        category: revenueForm.type,
        description: revenueForm.notes || revenueForm.type,
        amount: parseFloat(revenueForm.amount),
        created_by: authUser.id,
      })

      if (error) throw error

      const { data: transactionsData } = await supabase.from('financial_transactions').select('*').order('transaction_date', { ascending: false })
      if (transactionsData) setTransactions(transactionsData as Transaction[])
      
      setShowRevenueModal(false)
      setRevenueForm({ type: '', amount: '', date: '', notes: '' })
      toast('Revenue added successfully!')
    } catch (error: any) {
      console.error('Error adding revenue:', error)
      toast(`Error adding revenue: ${error.message}`)
    }
  }

  const handleAddExpense = async () => {
    try {
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      if (!authUser) {
        toast('Please log in to add expense')
        return
      }

      const payload: Record<string, any> = {
        transaction_date: expenseForm.date || new Date().toISOString().split('T')[0],
        type: 'expense',
        category: expenseForm.type,
        description: expenseForm.notes || expenseForm.type,
        amount: parseFloat(expenseForm.amount),
        created_by: authUser.id,
      }
      // Tag the expense to a budget/project when one is picked (migration 044).
      if (expenseForm.budget_id) payload.budget_id = expenseForm.budget_id

      let { error } = await supabase.from('financial_transactions').insert(payload)
      // If budget_id column isn't there yet, retry without it so logging still works.
      if (error?.message?.includes('budget_id')) {
        const { budget_id: _omit, ...withoutBudget } = payload
        ;({ error } = await supabase.from('financial_transactions').insert(withoutBudget))
      }

      if (error) throw error

      const { data: transactionsData } = await supabase.from('financial_transactions').select('*').order('transaction_date', { ascending: false })
      if (transactionsData) setTransactions(transactionsData as Transaction[])

      setShowExpenseModal(false)
      setExpenseForm({ type: '', amount: '', date: '', notes: '', budget_id: '' })
      toast('Expense added successfully!')
    } catch (error: any) {
      console.error('Error adding expense:', error)
      toast(`Error adding expense: ${error.message}`)
    }
  }

  const handleAddBudgetItem = () => {
    setBudgetForm({
      ...budgetForm,
      items: [...budgetForm.items, { item_name: '', category: '', quantity: '1', unit_price: '', total_amount: '', notes: '' }],
    })
  }

  const handleRemoveBudgetItem = (index: number) => {
    setBudgetForm({
      ...budgetForm,
      items: budgetForm.items.filter((_, i) => i !== index),
    })
  }

  const handleBudgetItemChange = (index: number, field: string, value: string) => {
    const newItems = [...budgetForm.items]
    newItems[index] = { ...newItems[index], [field]: value }
    
    if (field === 'quantity' || field === 'unit_price') {
      const qty = parseFloat(newItems[index].quantity) || 0
      const price = parseFloat(newItems[index].unit_price) || 0
      newItems[index].total_amount = (qty * price).toFixed(2)
    }
    
    setBudgetForm({ ...budgetForm, items: newItems })
  }

  const handleCardPriceChange = (name: string, price: string) => {
    setCardPrices({ ...cardPrices, [name]: price })
  }

  const handleAddCustomCardItem = () => {
    if (!newCardItemName.trim()) return
    setCustomCardItems([
      ...customCardItems,
      { id: `${Date.now()}`, name: newCardItemName.trim(), price: newCardItemPrice },
    ])
    setNewCardItemName('')
    setNewCardItemPrice('')
    setShowAddCardItem(false)
  }

  const handleRemoveCustomCardItem = (id: string) => {
    setCustomCardItems(customCardItems.filter((i) => i.id !== id))
  }

  // Switching Type changes which cards apply, so clear whatever prices/custom
  // cards were entered for the previous type — carrying them over would be
  // confusing (and could silently double-count if two types happen to share
  // a card name).
  const handleEventTypeChange = (newType: string) => {
    setBudgetForm({ ...budgetForm, event_type: newType })
    setCardPrices({})
    setCustomCardItems([])
    setShowAddCardItem(false)
    setNewCardItemName('')
    setNewCardItemPrice('')
  }

  const resetBudgetForm = () => {
    setBudgetForm({
      event_name: '',
      event_type: 'game_day',
      event_date: '',
      event_end_date: '',
      description: '',
      total_amount: '',
      items: [{ item_name: '', category: '', quantity: '1', unit_price: '', total_amount: '', notes: '' }],
    })
    setCardPrices({})
    setCustomCardItems([])
    setShowAddCardItem(false)
    setNewCardItemName('')
    setNewCardItemPrice('')
  }

  // The estimate that feeds both the "Estimated from items" hint and the
  // fallback total when the finance admin doesn't type their own total.
  // Every Type except Equipment/Stocks is built from the card grid;
  // Equipment/Stocks still uses the generic line-item list.
  const computeEstimatedTotal = () => {
    if (budgetForm.event_type !== 'equipment_stocks') {
      const templates = EXPENSE_TEMPLATES_BY_TYPE[budgetForm.event_type] || []
      const predefinedSum = templates.reduce(
        (sum, name) => sum + (parseFloat(cardPrices[name]) || 0), 0
      )
      const customSum = customCardItems.reduce(
        (sum, i) => sum + (parseFloat(i.price) || 0), 0
      )
      return predefinedSum + customSum
    }
    return budgetForm.items.reduce((sum, item) => sum + (parseFloat(item.total_amount) || 0), 0)
  }

  const handleSubmitBudget = async () => {
    if (!budgetForm.event_name || !budgetForm.event_date) {
      toast('Please fill in event name and date')
      return
    }

    // Use manually entered total_amount if provided, otherwise calculate from
    // the Game Day cards or the generic item list, whichever the Type uses.
    let totalAmount = parseFloat(budgetForm.total_amount) || 0
    if (totalAmount === 0) {
      totalAmount = computeEstimatedTotal()
    }

    if (totalAmount === 0) {
      toast('Please enter a total budget amount or add expenses with valid amounts')
      return
    }

    setSavingBudget(true)
    try {
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      if (!authUser) {
        toast('Please log in to create budget')
        setSavingBudget(false)
        return
      }

      const budgetPayload: Record<string, any> = {
        event_name: budgetForm.event_name,
        event_type: budgetForm.event_type,
        event_date: budgetForm.event_date,
        description: budgetForm.description,
        total_amount: totalAmount, // Use calculated or manually entered total
        status: 'pending',
        created_by: authUser.id,
      }
      // event_end_date is a newer column (migration 045) — only send it if set,
      // and fall back gracefully below if the migration hasn't been applied yet.
      if (budgetForm.event_end_date) budgetPayload.event_end_date = budgetForm.event_end_date

      let { data: budget, error: budgetError } = await supabase
        .from('budgets')
        .insert(budgetPayload)
        .select('id')
        .single()

      if (budgetError?.message?.includes('event_end_date')) {
        const { event_end_date: _omit, ...withoutEndDate } = budgetPayload
        const retry = await supabase.from('budgets').insert(withoutEndDate).select('id').single()
        budget = retry.data
        budgetError = retry.error
      }

      if (budgetError) throw budgetError
      if (!budget) throw new Error('Budget was not created — please try again.')

      // Every Type except Equipment/Stocks comes from the card grid
      // (predefined + custom cards); Equipment/Stocks still uses the generic
      // line-item list, which carries more detail (category/qty/notes) than
      // a simple price card.
      const cardCategoryLabel = EVENT_TYPE_LABELS[budgetForm.event_type] || budgetForm.event_type
      const itemsToInsert = budgetForm.event_type !== 'equipment_stocks'
        ? [
            ...(EXPENSE_TEMPLATES_BY_TYPE[budgetForm.event_type] || [])
              .filter((name) => parseFloat(cardPrices[name]) > 0)
              .map((name) => ({
                budget_id: budget.id,
                item_name: name,
                category: cardCategoryLabel,
                quantity: 1,
                unit_price: parseFloat(cardPrices[name]),
                total_amount: parseFloat(cardPrices[name]),
                notes: null,
              })),
            ...customCardItems
              .filter((i) => i.name && parseFloat(i.price) > 0)
              .map((i) => ({
                budget_id: budget.id,
                item_name: i.name,
                category: cardCategoryLabel,
                quantity: 1,
                unit_price: parseFloat(i.price),
                total_amount: parseFloat(i.price),
                notes: null,
              })),
          ]
        : budgetForm.items
            .filter((item) => item.item_name && parseFloat(item.total_amount) > 0)
            .map((item) => ({
              budget_id: budget.id,
              item_name: item.item_name,
              category: item.category || null,
              quantity: parseInt(item.quantity) || 1,
              unit_price: parseFloat(item.unit_price) || 0,
              total_amount: parseFloat(item.total_amount) || 0,
              notes: item.notes || null,
            }))

      if (itemsToInsert.length > 0) {
        const { error: itemsError } = await supabase.from('budget_items').insert(itemsToInsert)
        if (itemsError) throw itemsError
      }

      const { db } = await import('@/lib/db-helpers')
      const budgetsData = await db.getBudgets(authUser.id, user?.role || '')
      setBudgets(budgetsData as Budget[])

      // Notify admins about new budget submission
      await db.createNotificationForRole('admin', {
        title: 'New Budget Pending Approval',
        message: `A new budget "${budgetForm.event_name}" (${budgetForm.event_type}) has been submitted for approval.`,
        type: 'info',
        action_url: `/finance?budget=${budget.id}`,
      })

      setShowBudgetModal(false)
      resetBudgetForm()
      toast('Budget submitted for approval!')
    } catch (error: any) {
      console.error('Error creating budget:', error)
      // Salaries / Medical Stock / Equipment-Stocks are new categories (migration
      // 045) — give a clear, actionable message if that hasn't been applied yet
      // instead of surfacing the raw constraint error.
      if (error.message?.includes('budgets_event_type_check')) {
        toast('This budget category isn\'t enabled yet — ask your admin to apply the latest database update, or pick one of the original categories (Game Day, Training Session, Gathering, Event, Other) for now.')
      } else {
        toast(`Error creating budget: ${error.message}`)
      }
    } finally {
      setSavingBudget(false)
    }
  }

  const handleApproveBudget = async (budgetId: string) => {
    try {
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      if (!authUser) {
        toast('Please log in to approve budgets')
        return
      }

      const { db } = await import('@/lib/db-helpers')
      await db.approveBudget(budgetId, authUser.id)
      
      // Notification is created in approveBudget function
      
      const budgetsData = await db.getBudgets(authUser.id, user?.role || '')
      setBudgets(budgetsData)
      toast('Budget approved successfully!')
    } catch (error: any) {
      console.error('Error approving budget:', error)
      toast(`Error approving budget: ${error.message}`)
    }
  }

  const handleRejectBudget = async (budgetId: string, reason: string) => {
    if (!reason.trim()) {
      toast('Please provide a reason for rejection')
      return
    }

    try {
      const supabase = createClient()
      const { data: { user: authUser } } = await supabase.auth.getUser()
      if (!authUser) {
        toast('Please log in to reject budgets')
        return
      }

      const { db } = await import('@/lib/db-helpers')
      await db.rejectBudget(budgetId, authUser.id, reason)
      
      // Notification is created in rejectBudget function
      
      const budgetsData = await db.getBudgets(authUser.id, user?.role || '')
      setBudgets(budgetsData)
      toast('Budget rejected successfully!')
    } catch (error: any) {
      console.error('Error rejecting budget:', error)
      toast(`Error rejecting budget: ${error.message}`)
    }
  }

  const persistDismissedBudgets = (next: Set<string>) => {
    try { if (user?.user_id) localStorage.setItem(`dismissed_budgets_${user.user_id}`, JSON.stringify([...next])) } catch {}
  }
  const dismissBudget = (id: string) => setDismissedBudgets((prev) => { const n = new Set(prev).add(id); persistDismissedBudgets(n); return n })
  const restoreBudget = (id: string) => setDismissedBudgets((prev) => { const n = new Set(prev); n.delete(id); persistDismissedBudgets(n); return n })

  const filteredTransactions = transactions.filter(transaction => {
    if (filterType !== 'all' && transaction.type !== filterType) return false
    if (filterDateFrom && new Date(transaction.date) < new Date(filterDateFrom)) return false
    if (filterDateTo && new Date(transaction.date) > new Date(filterDateTo)) return false
    return true
  })

  const loadSessionAttendance = async (sessionId: string) => {
    if (!sessionId) return

    setLoadingAttendance(true)
    try {
      // Use the service-role API instead of a direct query: a finance admin's
      // RLS can't read the players / user_profiles rows the old inner-join
      // needed, so that query returned zero rows and every count read 0.
      const res = await fetch(`/api/attendance/session/${sessionId}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setSessionAttendance({
        present: data.present || 0,
        absent: data.absent || 0,
        justified: data.justified || 0,
        injured: data.injured || 0,
        total: data.total || 0,
        attendanceRate: data.attendanceRate || 0,
        details: data.details || [],
      })
    } catch (error) {
      console.error('Error loading session attendance:', error)
      setSessionAttendance({ present: 0, absent: 0, justified: 0, injured: 0, total: 0, attendanceRate: 0, details: [] })
    } finally {
      setLoadingAttendance(false)
    }
  }

  const loadMatchAttendance = async (matchId: string) => {
    if (!matchId) return

    setLoadingAttendance(true)
    try {
      // Service-role API, same reason as the session loader: a finance admin's
      // RLS can't read the joined selection rows, so the old query read zeros.
      const res = await fetch(`/api/attendance/match/${matchId}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setMatchAttendance({
        starting: data.starting || 0,
        substitutes: data.substitutes || 0,
        total: data.total || 0,
        details: [],
      })
    } catch (error) {
      console.error('Error loading match attendance:', error)
      setMatchAttendance({ starting: 0, substitutes: 0, total: 0, details: [] })
    } finally {
      setLoadingAttendance(false)
    }
  }

  if (loading) {
    return (
      <Layout pageTitle="Finance">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
        </div>
      </Layout>
    )
  }

  if (!user) return null

  const totalRevenue = transactions.filter(t => t.type === 'revenue').reduce((sum, t) => sum + t.amount, 0)
  const totalExpenses = transactions.filter(t => t.type === 'expense').reduce((sum, t) => sum + t.amount, 0)
  const netBalance = totalRevenue - totalExpenses
  const buildMonthlyData = (items: Transaction[]) => {
    const now = new Date()
    const months: Array<{ key: string; label: string }> = []
    for (let i = 5; i >= 0; i -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${date.getFullYear()}-${date.getMonth() + 1}`
      const label = date.toLocaleDateString('en-US', { month: 'short' })
      months.push({ key, label })
    }

    const revenue = months.map((month) => {
      return items
        .filter((t) => t.type === 'revenue' && t.date)
        .filter((t) => {
          const d = new Date(t.date)
          const key = `${d.getFullYear()}-${d.getMonth() + 1}`
          return key === month.key
        })
        .reduce((sum, t) => sum + t.amount, 0)
    })

    const expenses = months.map((month) => {
      return items
        .filter((t) => t.type === 'expense' && t.date)
        .filter((t) => {
          const d = new Date(t.date)
          const key = `${d.getFullYear()}-${d.getMonth() + 1}`
          return key === month.key
        })
        .reduce((sum, t) => sum + t.amount, 0)
    })

    return {
      labels: months.map((m) => m.label),
      revenue,
      expenses,
    }
  }

  const monthlyData = buildMonthlyData(transactions)

  const chartData = {
    labels: monthlyData.labels,
    datasets: [
      {
        label: 'Revenue',
        data: monthlyData.revenue,
        backgroundColor: 'rgba(45, 184, 138, 0.75)',
        borderColor: '#2DB88A',
        borderWidth: 2,
        borderRadius: 4,
      },
      {
        label: 'Expenses',
        data: monthlyData.expenses,
        backgroundColor: 'rgba(224, 87, 87, 0.75)',
        borderColor: '#E05757',
        borderWidth: 2,
        borderRadius: 4,
      },
    ],
  }

  // Chart.js renders on <canvas> — CSS variables don't work there.
  // These values match the default navy dark theme tokens.
  const CHART_TEXT  = '#8FA3BB'   // --t2
  const CHART_GRID  = 'rgba(255,255,255,0.07)' // --b1
  const CHART_TOOLTIP_BG = '#112035' // --p7

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top' as const,
        labels: {
          color: CHART_TEXT,
          font: { size: 12 },
          boxWidth: 12,
          padding: 16,
        },
      },
      tooltip: {
        mode: 'index' as const,
        intersect: false,
        backgroundColor: CHART_TOOLTIP_BG,
        titleColor: '#EDF2F8',
        bodyColor: CHART_TEXT,
        borderColor: CHART_GRID,
        borderWidth: 1,
        padding: 10,
        callbacks: {
          label: (ctx: any) => ` ${ctx.dataset.label}: UGX ${ctx.parsed.y.toLocaleString()}`,
        },
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        grid: { color: CHART_GRID },
        ticks: {
          color: CHART_TEXT,
          callback: (v: any) => `UGX ${Number(v).toLocaleString()}`,
        },
        border: { color: CHART_GRID },
      },
      x: {
        grid: { display: false },
        ticks: { color: CHART_TEXT },
        border: { color: CHART_GRID },
      },
    },
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'approved':
        return 'bg-success/10 text-success'
      case 'rejected':
        return 'bg-[#E05757]/10 text-[#E05757]'
      case 'pending':
        return 'bg-warning/10 text-warning'
      default:
        return 'bg-tm-surface-hover/10 text-tm-text-3'
    }
  }

  return (
    <Layout pageTitle="Financial Management">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
          <div>
            <h1 className="text-[20px] font-medium text-tm-text-1">Financial Management</h1>
            <p className="text-[13px] text-tm-text-3">Track revenue, expenses, and budgets</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user?.role === 'finance_admin' && (
              <>
                <button
                  onClick={() => setShowAttendanceView(!showAttendanceView)}
                  className="bg-primary text-tm-on-secondary px-3.5 py-2 rounded-[8px] text-[13px] font-semibold hover:opacity-90 hover:-translate-y-0.5 transition-all duration-200 shadow-soft hover:shadow-medium inline-flex items-center whitespace-nowrap"
                >
                  <Calendar className="w-4 h-4 mr-1.5" />
                  View Attendance
                </button>
                <button
                  onClick={() => setShowBudgetModal(true)}
                  className="bg-info text-white px-3.5 py-2 rounded-[8px] text-[13px] font-semibold hover:bg-info-dark hover:-translate-y-0.5 transition-all duration-200 shadow-soft hover:shadow-medium inline-flex items-center whitespace-nowrap"
                >
                  <FileText className="w-4 h-4 mr-1.5" />
                  Create Budget
                </button>
              </>
            )}
            <button
              onClick={() => setShowRevenueModal(true)}
              className="bg-success text-white px-3.5 py-2 rounded-[8px] text-[13px] font-semibold hover:opacity-90 hover:-translate-y-0.5 transition-all duration-200 shadow-soft hover:shadow-medium inline-flex items-center whitespace-nowrap"
            >
              <Plus className="w-4 h-4 mr-1.5" />
              Add Revenue
            </button>
            <button
              onClick={() => setShowExpenseModal(true)}
              className="bg-secondary text-tm-on-secondary px-3.5 py-2 rounded-[8px] text-[13px] font-semibold hover:opacity-90 hover:-translate-y-0.5 transition-all duration-200 shadow-soft hover:shadow-medium inline-flex items-center whitespace-nowrap"
            >
              <Plus className="w-4 h-4 mr-1.5" />
              Add Expense
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <StatCard title="Total Revenue" value={formatCurrency(totalRevenue)} icon={TrendingUp} iconColor="bg-success" iconTextColor="text-white" description="All revenue transactions" />
          <StatCard title="Total Expenses" value={formatCurrency(totalExpenses)} icon={TrendingDown} iconColor="bg-secondary" iconTextColor="text-tm-on-secondary" description="All expense transactions" />
          <StatCard title="Net Balance" value={formatCurrency(netBalance)} icon={DollarSign} iconColor="bg-primary" iconTextColor="text-tm-on-secondary" description="Revenue minus expenses" />
        </div>

        {/* Attendance View Section for Finance Admin */}
        {user?.role === 'finance_admin' && showAttendanceView && (
          <div className="bg-tm-surface rounded-card p-6 border border-tm-border shadow-soft">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-2xl font-bold text-tm-text-1 flex items-center">
                <Calendar className="w-6 h-6 mr-2 text-primary" />
                Attendance Summary
              </h2>
              <button
                onClick={() => {
                  setShowAttendanceView(false)
                  setSelectedSessionId('')
                  setSelectedMatchId('')
                  setSessionAttendance(null)
                  setMatchAttendance(null)
                }}
                className="modal-close-btn"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Training Session Attendance */}
              <div>
                <h3 className="text-lg font-semibold text-tm-text-1 mb-4">Training Session Attendance</h3>
                <select
                  value={selectedSessionId}
                  onChange={(e) => {
                    setSelectedSessionId(e.target.value)
                    setMatchAttendance(null)
                    setSelectedMatchId('')
                    if (e.target.value) {
                      loadSessionAttendance(e.target.value)
                    } else {
                      setSessionAttendance(null)
                    }
                  }}
                  className="w-full px-4 py-2 border-2 border-tm-border rounded-lg focus:ring-2 focus:ring-primary focus:border-primary transition-all mb-4"
                >
                  <option value="">Select a training session...</option>
                  {trainingSessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      {new Date(session.session_date).toLocaleDateString()} - {session.description || `Session ${session.id.slice(0, 8)}`}
                    </option>
                  ))}
                </select>

                {loadingAttendance && selectedSessionId && (
                  <div className="text-center py-4">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
                  </div>
                )}

                {sessionAttendance && !loadingAttendance && (
                  <div className="bg-tm-surface-hover/50 rounded-lg p-4 space-y-2">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-sm text-tm-text-3">Present</p>
                        <p className="text-2xl font-bold text-success">{sessionAttendance.present}</p>
                      </div>
                      <div>
                        <p className="text-sm text-tm-text-3">Absent</p>
                        <p className="text-2xl font-bold text-secondary">{sessionAttendance.absent}</p>
                      </div>
                      <div>
                        <p className="text-sm text-tm-text-3">Justified Absence</p>
                        <p className="text-2xl font-bold text-warning">{sessionAttendance.justified}</p>
                      </div>
                      <div>
                        <p className="text-sm text-tm-text-3">Injured</p>
                        <p className="text-2xl font-bold text-info">{sessionAttendance.injured}</p>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-tm-border">
                      <p className="text-sm text-tm-text-3">Total Players</p>
                      <p className="text-xl font-bold text-tm-text-1">{sessionAttendance.total}</p>
                      <p className="text-sm text-tm-text-3 mt-1">Attendance Rate: {sessionAttendance.attendanceRate}%</p>
                    </div>
                  </div>
                )}
              </div>

              {/* Game Day/Match Attendance */}
              <div>
                <h3 className="text-lg font-semibold text-tm-text-1 mb-4">Game Day Attendance</h3>
                <select
                  value={selectedMatchId}
                  onChange={(e) => {
                    setSelectedMatchId(e.target.value)
                    setSessionAttendance(null)
                    setSelectedSessionId('')
                    if (e.target.value) {
                      loadMatchAttendance(e.target.value)
                    } else {
                      setMatchAttendance(null)
                    }
                  }}
                  className="w-full px-4 py-2 border-2 border-tm-border rounded-lg focus:ring-2 focus:ring-primary focus:border-primary transition-all mb-4"
                >
                  <option value="">Select a match...</option>
                  {matches.map((match) => (
                    <option key={match.id} value={match.id}>
                      {new Date(match.match_date).toLocaleDateString()} - vs {match.opponent} ({match.tournament_type})
                    </option>
                  ))}
                </select>

                {loadingAttendance && selectedMatchId && (
                  <div className="text-center py-4">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto"></div>
                  </div>
                )}

                {matchAttendance && !loadingAttendance && (
                  <div className="bg-tm-surface-hover/50 rounded-lg p-4 space-y-2">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-sm text-tm-text-3">Starting Lineup</p>
                        <p className="text-2xl font-bold text-success">{matchAttendance.starting}</p>
                      </div>
                      <div>
                        <p className="text-sm text-tm-text-3">Substitutes</p>
                        <p className="text-2xl font-bold text-primary">{matchAttendance.substitutes}</p>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-tm-border">
                      <p className="text-sm text-tm-text-3">Total Selected</p>
                      <p className="text-xl font-bold text-tm-text-1">{matchAttendance.total}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {(user?.role === 'finance_admin' || user?.role === 'admin') && budgets.length > 0 && (
          <div className="bg-tm-surface rounded-card p-6 border border-tm-border shadow-soft">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
              <h2 className="text-2xl font-bold text-tm-text-1 flex items-center">
                <FileText className="w-6 h-6 mr-2 text-info" />
                Budget Requests
              </h2>
              {dismissedBudgets.size > 0 && (
                <button
                  onClick={() => setShowDismissedBudgets((v) => !v)}
                  className="text-xs font-medium text-tm-text-3 hover:text-tm-text-1 underline underline-offset-2"
                >
                  {showDismissedBudgets ? 'Hide dismissed' : `Show dismissed (${dismissedBudgets.size})`}
                </button>
              )}
            </div>
            <div className="space-y-4">
              {budgets.filter((b) => showDismissedBudgets || !dismissedBudgets.has(b.id)).map((budget) => {
                const isDismissed = dismissedBudgets.has(budget.id)
                return (
                <div key={budget.id} className={`p-4 bg-tm-surface-hover/50 rounded-lg border border-tm-border hover:bg-tm-surface-hover transition-colors relative ${isDismissed ? 'opacity-60' : ''}`}>
                  <button
                    onClick={() => (isDismissed ? restoreBudget(budget.id) : dismissBudget(budget.id))}
                    title={isDismissed ? 'Restore card' : 'Dismiss card'}
                    className="absolute top-3 right-3 p-1.5 text-tm-text-3 hover:text-tm-text-1 hover:bg-tm-surface-hover rounded-md transition-colors z-10"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pr-8">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-3 flex-wrap mb-2">
                        <h3 className="font-bold text-tm-text-1 break-words">{budget.event_name}</h3>
                        <span className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap ${getStatusColor(budget.status)}`}>
                          {budget.status.charAt(0).toUpperCase() + budget.status.slice(1)}
                        </span>
                      </div>
                      <p className="text-sm text-tm-text-3 mb-1">
                        {budget.event_type.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())} • {new Date(budget.event_date).toLocaleDateString()}
                        {(budget as any).event_end_date && (budget as any).event_end_date !== budget.event_date && (
                          <> – {new Date((budget as any).event_end_date).toLocaleDateString()}</>
                        )}
                      </p>
                      <p className="text-sm text-tm-text-3">{budget.description}</p>
                      <p className="text-lg font-bold text-primary mt-2">{formatCurrency(budget.total_amount)}</p>
                    </div>
                    {user?.role === 'admin' && budget.status === 'pending' && (
                      <div className="flex items-center gap-2 flex-shrink-0 sm:ml-4">
                        <button
                          onClick={() => handleApproveBudget(budget.id)}
                          className="px-4 py-2 bg-success text-white rounded-[6px] font-semibold hover:opacity-90 transition-colors text-sm"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => {
                            const reason = prompt('Enter rejection reason:')
                            if (reason) handleRejectBudget(budget.id, reason)
                          }}
                          className="px-4 py-2 bg-secondary text-tm-on-secondary rounded-[6px] font-semibold hover:opacity-90 transition-colors text-sm"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                )
              })}
            </div>
          </div>
        )}

        <div className="bg-tm-surface rounded-card p-6 border border-tm-border shadow-soft">
          <h3 className="text-xl font-bold text-tm-text-1 mb-4">Monthly Financial Trend</h3>
          {transactions.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2">
              <div className="text-tm-text-3 text-sm">No transactions recorded yet.</div>
              <div className="text-tm-text-3 text-xs opacity-60">Add revenue or expenses above to see the trend chart.</div>
            </div>
          ) : (
            <div className="h-64">
              <Bar data={chartData} options={chartOptions} />
            </div>
          )}
        </div>

        <div className="bg-tm-surface rounded-card p-6 border border-tm-border shadow-soft">
          <h3 className="text-lg font-bold text-tm-text-1 mb-4">Filter Transactions</h3>
          {/* All three controls share one height and style so they line up.
              Native <select> and <input type="date"> otherwise render at
              slightly different heights, which is what looked uneven. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 items-end">
            <div className="flex flex-col">
              <label className="block text-sm font-medium text-tm-text-3 mb-2">Type</label>
              <select value={filterType} onChange={(e) => setFilterType(e.target.value as 'all' | 'revenue' | 'expense')} className="w-full h-12 px-4 border-2 border-tm-border rounded-[6px] bg-tm-surface text-tm-text-1 focus:ring-2 focus:ring-primary focus:border-primary transition-all">
                <option value="all">All Types</option>
                <option value="revenue">Revenue</option>
                <option value="expense">Expense</option>
              </select>
            </div>
            <div className="flex flex-col">
              <label className="block text-sm font-medium text-tm-text-3 mb-2">Date From</label>
              <input type="date" value={filterDateFrom} onChange={(e) => setFilterDateFrom(e.target.value)} className="w-full h-12 px-4 border-2 border-tm-border rounded-[6px] bg-tm-surface text-tm-text-1 focus:ring-2 focus:ring-primary focus:border-primary transition-all" />
            </div>
            <div className="flex flex-col">
              <label className="block text-sm font-medium text-tm-text-3 mb-2">Date To</label>
              <input type="date" value={filterDateTo} onChange={(e) => setFilterDateTo(e.target.value)} className="w-full h-12 px-4 border-2 border-tm-border rounded-[6px] bg-tm-surface text-tm-text-1 focus:ring-2 focus:ring-primary focus:border-primary transition-all" />
            </div>
          </div>
        </div>

        <div className="bg-tm-surface rounded-card shadow-soft border border-tm-border overflow-hidden">
          <div className="px-6 py-4 border-b border-tm-border bg-tm-surface-hover">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-tm-text-1">Transactions ({filteredTransactions.length})</h2>
              <button
                onClick={handleExportTransactions}
                className="px-4 py-2 bg-primary text-tm-on-secondary rounded-[6px] font-medium hover:opacity-90 transition-colors inline-flex items-center text-sm"
              >
                <Download className="w-4 h-4 mr-2" />
                Export
              </button>
            </div>
          </div>

          {filteredTransactions.length === 0 ? (
            <div className="p-12 text-center">
              <div className="inline-flex items-center justify-center w-20 h-20 bg-tm-surface-hover rounded-full mb-4">
                <DollarSign className="w-10 h-10 text-tm-text-3" />
              </div>
              <p className="text-xl font-bold text-tm-text-1 mb-2">No transactions found</p>
              <p className="text-tm-text-3">Add your first revenue or expense transaction</p>
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-tm-border">
                {filteredTransactions.map((transaction) => (
                  <div key={transaction.id} className="p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-sm text-tm-text-3">{new Date(transaction.date).toLocaleDateString()}</p>
                      <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${transaction.type === 'revenue' ? 'bg-success/10 text-success' : 'bg-[#E05757]/10 text-[#E05757]'}`}>
                        {transaction.type === 'revenue' ? 'Revenue' : 'Expense'}
                      </span>
                    </div>
                    <div>
                      <p className="font-semibold text-tm-text-1">{transaction.category}</p>
                      <p className="text-sm text-tm-text-3">{transaction.description || 'No description'}</p>
                    </div>
                    <div className={`text-lg font-bold ${transaction.type === 'revenue' ? 'text-success' : 'text-secondary'}`}>
                      {transaction.type === 'revenue' ? '+' : '-'}{formatCurrency(transaction.amount)}
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full">
                <thead className="bg-tm-surface-hover">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-bold text-tm-text-1 uppercase">Date</th>
                    <th className="px-6 py-3 text-left text-xs font-bold text-tm-text-1 uppercase">Type</th>
                    <th className="px-6 py-3 text-left text-xs font-bold text-tm-text-1 uppercase">Category</th>
                    <th className="px-6 py-3 text-left text-xs font-bold text-tm-text-1 uppercase">Amount</th>
                    <th className="px-6 py-3 text-left text-xs font-bold text-tm-text-1 uppercase">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-tm-border">
                  {filteredTransactions.map((transaction) => (
                    <tr key={transaction.id} className="hover:bg-tm-surface-hover transition-colors">
                      <td className="px-6 py-4 text-sm text-tm-text-3">{new Date(transaction.date).toLocaleDateString()}</td>
                      <td className="px-6 py-4">
                        <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-medium ${transaction.type === 'revenue' ? 'bg-success/10 text-success' : 'bg-[#E05757]/10 text-[#E05757]'}`}>
                          {transaction.type === 'revenue' ? 'Revenue' : 'Expense'}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-tm-text-1 font-medium">{transaction.category}</td>
                      <td className={`px-6 py-4 font-bold ${transaction.type === 'revenue' ? 'text-success' : 'text-secondary'}`}>
                        {transaction.type === 'revenue' ? '+' : '-'}{formatCurrency(transaction.amount)}
                      </td>
                      <td className="px-6 py-4 text-sm text-tm-text-3">{transaction.description || 'No description'}</td>
                    </tr>
                  ))}
                </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {showBudgetModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="bg-tm-surface rounded-card shadow-soft w-full max-w-[95vw] sm:max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="p-4 sm:p-6 border-b border-tm-border">
              <div className="flex items-center justify-between">
                <h3 className="text-2xl font-bold text-tm-text-1">Create Budget Request</h3>
                <button onClick={() => { setShowBudgetModal(false); resetBudgetForm() }} className="text-tm-text-3 hover:text-tm-text-1 transition-colors">
                  <X className="w-6 h-6" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Type comes first — it drives which expense cards render
                    below (Game Day gets match-day cost cards; other types
                    still use the generic item list until their cards are
                    defined too). */}
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Type *</label>
                  <select value={budgetForm.event_type} onChange={(e) => handleEventTypeChange(e.target.value)} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary">
                    <option value="game_day">Game Day</option>
                    <option value="training_session">Training Session</option>
                    <option value="gathering">Gathering</option>
                    <option value="event">Event</option>
                    <option value="salaries">Salaries</option>
                    <option value="medical_stock">Medical Stock</option>
                    <option value="equipment_stocks">Equipment/Stocks</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Name *</label>
                  <input type="text" value={budgetForm.event_name} onChange={(e) => setBudgetForm({ ...budgetForm, event_name: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary" required />
                </div>
                {/* Duration — a start and end date instead of a single day, so
                    multi-day budgets (e.g. an away tournament weekend) can be
                    represented properly. End date is optional; a single-day
                    budget just leaves it blank. */}
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">Start Date *</label>
                  <input type="date" value={budgetForm.event_date} onChange={(e) => setBudgetForm({ ...budgetForm, event_date: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary" required />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-tm-text-1 mb-2">
                    End Date <span className="font-normal text-tm-text-3">(optional)</span>
                  </label>
                  <input
                    type="date"
                    value={budgetForm.event_end_date}
                    min={budgetForm.event_date || undefined}
                    onChange={(e) => setBudgetForm({ ...budgetForm, event_end_date: e.target.value })}
                    className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Description</label>
                <textarea value={budgetForm.description} onChange={(e) => setBudgetForm({ ...budgetForm, description: e.target.value })} rows={3} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary" placeholder="Describe the event and budget purpose..." />
              </div>

              {budgetForm.event_type !== 'equipment_stocks' ? (
                /* Card-based expenses — every Type except Equipment/Stocks.
                   Types with suggested cards (Game Day, Training Session,
                   Salaries, Event, Gathering) show those first; Medical Stock
                   and Other have no suggestions, since those items vary too
                   much to predict — the finance admin just adds each one by
                   hand and states what it is. Any type can add a custom card
                   for anything not listed. */
                <div className="border-t border-tm-border pt-4">
                  <div className="mb-4">
                    <h4 className="text-lg font-bold text-tm-text-1">Expenses</h4>
                    <p className="text-xs text-tm-text-3 mt-0.5">
                      {(EXPENSE_TEMPLATES_BY_TYPE[budgetForm.event_type] || []).length > 0
                        ? 'Fill in an estimated price for the ones that apply — leave the rest blank.'
                        : 'Add each expense you need, with its name and an estimated price.'}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {(EXPENSE_TEMPLATES_BY_TYPE[budgetForm.event_type] || []).map((name) => (
                      <div key={name} className="p-4 bg-tm-surface-hover/50 rounded-lg border border-tm-border">
                        <p className="text-sm font-semibold text-tm-text-1 mb-2">{name}</p>
                        <label className="block text-xs font-medium text-tm-text-3 mb-1">Estimated Price (UGX)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={cardPrices[name] || ''}
                          onChange={(e) => handleCardPriceChange(name, e.target.value)}
                          placeholder="0"
                          className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                        />
                      </div>
                    ))}

                    {customCardItems.map((item) => (
                      <div key={item.id} className="p-4 bg-tm-surface-hover/50 rounded-lg border border-tm-border">
                        <div className="flex items-start justify-between mb-2">
                          <p className="text-sm font-semibold text-tm-text-1 truncate pr-2">{item.name}</p>
                          <button onClick={() => handleRemoveCustomCardItem(item.id)} className="p-0.5 text-secondary hover:bg-secondary/10 rounded transition-colors flex-shrink-0" title="Remove">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <label className="block text-xs font-medium text-tm-text-3 mb-1">Estimated Price (UGX)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.price}
                          onChange={(e) => setCustomCardItems(customCardItems.map((i) => i.id === item.id ? { ...i, price: e.target.value } : i))}
                          placeholder="0"
                          className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm"
                        />
                      </div>
                    ))}

                    {/* "Add expense" card — for anything missing from the list above
                        (and the only way in for Medical Stock / Other, which have
                        no suggested cards). */}
                    {showAddCardItem ? (
                      <div className="p-4 bg-tm-surface-hover/50 rounded-lg border-2 border-dashed border-primary/40">
                        <label className="block text-xs font-medium text-tm-text-3 mb-1">Expense Name</label>
                        <input
                          type="text"
                          value={newCardItemName}
                          onChange={(e) => setNewCardItemName(e.target.value)}
                          placeholder="e.g., Match Officials"
                          className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm mb-2"
                          autoFocus
                        />
                        <label className="block text-xs font-medium text-tm-text-3 mb-1">Estimated Price (UGX)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={newCardItemPrice}
                          onChange={(e) => setNewCardItemPrice(e.target.value)}
                          placeholder="0"
                          className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm mb-3"
                        />
                        <div className="flex gap-2">
                          <button onClick={handleAddCustomCardItem} className="flex-1 px-3 py-1.5 bg-primary text-tm-on-secondary rounded-[6px] font-semibold text-xs hover:opacity-90 transition-colors">
                            Add
                          </button>
                          <button onClick={() => { setShowAddCardItem(false); setNewCardItemName(''); setNewCardItemPrice('') }} className="flex-1 px-3 py-1.5 border border-tm-border rounded-[6px] font-semibold text-xs text-tm-text-1 hover:bg-tm-surface-hover transition-colors">
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={() => setShowAddCardItem(true)}
                        className="p-4 rounded-lg border-2 border-dashed border-tm-border hover:border-primary/50 hover:bg-tm-surface-hover/30 transition-colors flex flex-col items-center justify-center gap-1.5 text-tm-text-3 hover:text-primary min-h-[110px]"
                      >
                        <Plus className="w-5 h-5" />
                        <span className="text-sm font-semibold">Add expense</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                /* Equipment/Stocks keeps the original detailed item list —
                   stock lines often need category/quantity/notes that a
                   simple price card doesn't capture. */
                <div className="border-t border-tm-border pt-4">
                  <div className="flex items-center justify-between mb-4">
                    <h4 className="text-lg font-bold text-tm-text-1">Budget Items</h4>
                    <button onClick={handleAddBudgetItem} className="px-4 py-2 bg-primary text-tm-on-secondary rounded-[6px] font-semibold hover:opacity-90 transition-colors flex items-center text-sm">
                      <Plus className="w-4 h-4 mr-2" />
                      Add Item
                    </button>
                  </div>
                  <div className="space-y-4">
                    {budgetForm.items.map((item, index) => (
                      <div key={index} className="p-4 bg-tm-surface-hover/50 rounded-lg border border-tm-border">
                        <div className="flex items-start justify-between mb-3">
                          <h5 className="font-semibold text-tm-text-1">Item {index + 1}</h5>
                          {budgetForm.items.length > 1 && (
                            <button onClick={() => handleRemoveBudgetItem(index)} className="p-1 text-secondary hover:bg-secondary/10 rounded transition-colors">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-sm font-medium text-tm-text-3 mb-1">Item Name *</label>
                            <input type="text" value={item.item_name} onChange={(e) => handleBudgetItemChange(index, 'item_name', e.target.value)} className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm" />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-tm-text-3 mb-1">Category</label>
                            <input type="text" value={item.category} onChange={(e) => handleBudgetItemChange(index, 'category', e.target.value)} className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm" placeholder="e.g., Equipment, Food, Transport" />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-tm-text-3 mb-1">Quantity</label>
                            <input type="number" min="1" value={item.quantity} onChange={(e) => handleBudgetItemChange(index, 'quantity', e.target.value)} className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm" />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-tm-text-3 mb-1">Unit Price (UGX)</label>
                            <input type="number" min="0" step="0.01" value={item.unit_price} onChange={(e) => handleBudgetItemChange(index, 'unit_price', e.target.value)} className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm" />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-tm-text-3 mb-1">Total Amount</label>
                            <input type="text" value={formatCurrency(parseFloat(item.total_amount) || 0)} disabled className="w-full px-3 py-2 border border-tm-border rounded-lg bg-tm-surface-hover text-sm font-semibold" />
                          </div>
                          <div>
                            <label className="block text-sm font-medium text-tm-text-3 mb-1">Notes</label>
                            <input type="text" value={item.notes} onChange={(e) => handleBudgetItemChange(index, 'notes', e.target.value)} className="w-full px-3 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary text-sm" />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Total sits at the bottom, right before submitting — it's the
                  number the whole budget request boils down to. Defaults to
                  the sum of the line items above; editable in case the finance
                  admin wants to round up or add a contingency. */}
              <div className="border-t border-tm-border pt-4">
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Total Budget (UGX) *</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={budgetForm.total_amount}
                  onChange={(e) => setBudgetForm({ ...budgetForm, total_amount: e.target.value })}
                  className="w-full px-4 py-3 text-lg font-bold border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="Enter total budget amount"
                  required
                />
                <p className="text-xs text-tm-text-3 mt-1.5">
                  Estimated from items: {formatCurrency(computeEstimatedTotal())}
                  {' — leave blank to use this estimate, or override with your own total.'}
                </p>
              </div>
            </div>
            <div className="p-6 border-t border-tm-border flex justify-end space-x-3">
              <button onClick={() => { setShowBudgetModal(false); resetBudgetForm() }} className="px-6 py-2 border border-tm-border rounded-[6px] font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors" disabled={savingBudget}>
                Cancel
              </button>
              <button onClick={handleSubmitBudget} className="px-6 py-2 bg-info text-white rounded-[6px] font-semibold hover:bg-info-dark transition-colors flex items-center disabled:opacity-50 disabled:cursor-not-allowed" disabled={savingBudget || !budgetForm.event_name || !budgetForm.event_date}>
                <Send className="w-4 h-4 mr-2" />
                {savingBudget ? 'Submitting...' : 'Submit for Approval'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRevenueModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="bg-tm-surface rounded-card shadow-soft w-full max-w-[95vw] sm:max-w-2xl">
            <div className="p-4 sm:p-6 border-b border-tm-border flex items-center justify-between">
              <h3 className="text-2xl font-bold text-tm-text-1">Add Revenue</h3>
              <button
                onClick={() => { setShowRevenueModal(false); setRevenueForm({ type: '', amount: '', date: '', notes: '' }) }}
                className="text-tm-text-3 hover:text-tm-text-1 transition-colors"
                aria-label="Close"
              >
                <X className="w-6 h-6" />
              </button>
            </div>
            <div className="p-4 sm:p-6 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Type</label>
                <select value={revenueForm.type} onChange={(e) => setRevenueForm({ ...revenueForm, type: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-success">
                  <option value="">Select type...</option>
                  <option value="Sponsorship">Sponsorship</option>
                  <option value="Membership Fees">Membership Fees</option>
                  <option value="Merchandise">Merchandise</option>
                  <option value="Match Fees">Match Fees</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Amount (UGX)</label>
                <input type="number" value={revenueForm.amount} onChange={(e) => setRevenueForm({ ...revenueForm, amount: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-success" placeholder="0" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Date</label>
                <input type="date" value={revenueForm.date} onChange={(e) => setRevenueForm({ ...revenueForm, date: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-success" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Notes</label>
                <textarea value={revenueForm.notes} onChange={(e) => setRevenueForm({ ...revenueForm, notes: e.target.value })} rows={3} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-success" placeholder="Optional notes..." />
              </div>
            </div>
            <div className="p-6 border-t border-tm-border flex justify-end space-x-3">
              <button onClick={() => { setShowRevenueModal(false); setRevenueForm({ type: '', amount: '', date: '', notes: '' }) }} className="px-6 py-2 border border-tm-border rounded-[6px] font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors">
                Cancel
              </button>
              <button onClick={handleAddRevenue} className="px-6 py-2 bg-success text-white rounded-[6px] font-semibold hover:opacity-90 transition-colors">
                Add Revenue
              </button>
            </div>
          </div>
        </div>
      )}

      {showExpenseModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-3 sm:p-4">
          <div className="bg-tm-surface rounded-card shadow-soft w-full max-w-[95vw] sm:max-w-2xl">
            <div className="p-4 sm:p-6 border-b border-tm-border flex items-center justify-between">
              <h3 className="text-2xl font-bold text-tm-text-1">Add Expense</h3>
              <button
                onClick={() => { setShowExpenseModal(false); setExpenseForm({ type: '', amount: '', date: '', notes: '', budget_id: '' }) }}
                className="text-tm-text-3 hover:text-tm-text-1 transition-colors"
                aria-label="Close"
              >
                <X className="w-6 h-6" />
              </button>
            </div>
            <div className="p-4 sm:p-6 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Type</label>
                <select value={expenseForm.type} onChange={(e) => setExpenseForm({ ...expenseForm, type: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-secondary">
                  <option value="">Select type...</option>
                  <option value="Equipment">Equipment</option>
                  <option value="Travel">Travel</option>
                  <option value="Facilities">Facilities</option>
                  <option value="Salaries">Salaries</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">
                  Project / Budget <span className="font-normal text-tm-text-3">(optional)</span>
                </label>
                <select value={expenseForm.budget_id} onChange={(e) => setExpenseForm({ ...expenseForm, budget_id: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-secondary">
                  <option value="">No project</option>
                  {budgets.map((b: any) => (
                    <option key={b.id} value={b.id}>{b.event_name}</option>
                  ))}
                </select>
                <p className="text-xs text-tm-text-3 mt-1">Tag this expense to a budget to track its spend on the dashboard burndown.</p>
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Amount (UGX)</label>
                <input type="number" value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-secondary" placeholder="0" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Date</label>
                <input type="date" value={expenseForm.date} onChange={(e) => setExpenseForm({ ...expenseForm, date: e.target.value })} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-secondary" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-tm-text-1 mb-2">Notes</label>
                <textarea value={expenseForm.notes} onChange={(e) => setExpenseForm({ ...expenseForm, notes: e.target.value })} rows={3} className="w-full px-4 py-2 border border-tm-border rounded-lg focus:outline-none focus:ring-2 focus:ring-secondary" placeholder="Optional notes..." />
              </div>
            </div>
            <div className="p-6 border-t border-tm-border flex justify-end space-x-3">
              <button onClick={() => { setShowExpenseModal(false); setExpenseForm({ type: '', amount: '', date: '', notes: '', budget_id: '' }) }} className="px-6 py-2 border border-tm-border rounded-[6px] font-semibold text-tm-text-1 hover:bg-tm-surface-hover transition-colors">
                Cancel
              </button>
              <button onClick={handleAddExpense} className="px-6 py-2 bg-secondary text-tm-on-secondary rounded-[6px] font-semibold hover:opacity-90 transition-colors">
                Add Expense
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  )
}
