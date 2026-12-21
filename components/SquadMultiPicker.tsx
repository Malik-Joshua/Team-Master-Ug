'use client'

import { ShieldCheck, Check } from 'lucide-react'
import { SQUAD_DEFS } from '@/lib/squads'

/**
 * Multi-select squad chooser used wherever a record (training, gym, match) must
 * say which squad(s) it concerns. Value is an array of "ageGroup:gender" keys.
 * Each session is usually one squad, but several can be picked for a joint
 * session where squads train together.
 */
export default function SquadMultiPicker({
  value,
  onChange,
  label = 'Squad(s) for this session',
  hint,
}: {
  value: string[]
  onChange: (next: string[]) => void
  label?: string
  hint?: string
}) {
  const toggle = (key: string) => {
    onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key])
  }
  return (
    <div>
      {label && <label className="block text-sm font-semibold text-tm-text-1 mb-1">{label} <span className="text-[#E05757]">*</span></label>}
      {hint && <p className="text-xs text-tm-text-3 mb-2">{hint}</p>}
      <div className="flex flex-wrap gap-2">
        {SQUAD_DEFS.map((s) => {
          const key = `${s.ageGroup}:${s.gender}`
          const on = value.includes(key)
          return (
            <button
              type="button"
              key={key}
              onClick={() => toggle(key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                on
                  ? 'bg-tm-secondary/15 border-tm-secondary text-tm-secondary'
                  : 'bg-tm-surface border-tm-border text-tm-text-3 hover:border-tm-secondary/50 hover:text-tm-text-1'
              }`}
            >
              {on ? <Check className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              {s.name}
            </button>
          )
        })}
      </div>
    </div>
  )
}
