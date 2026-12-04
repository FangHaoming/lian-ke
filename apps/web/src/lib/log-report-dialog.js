import { writable } from 'svelte/store'
import { buildLogReport, submitLogReport } from './log-report.js'
import { showToast } from '@lianke/ui/toast.js'

const LAST_REPORT_CODE_KEY = 'lianke_last_report_code'

function readLastReportCode() {
  try {
    return typeof localStorage === 'undefined' ? '' : localStorage.getItem(LAST_REPORT_CODE_KEY) || ''
  } catch {
    return ''
  }
}

const closedState = {
  open: false,
  busy: false,
  error: '',
  reportCode: '',
  lastReportCode: readLastReportCode(),
}

export const logReportDialog = writable(closedState)

export function openLogReportDialog() {
  logReportDialog.set({ ...closedState, open: true })
}

export function closeLogReportDialog() {
  logReportDialog.update((state) => (state.busy ? state : { ...closedState }))
}

export async function submitLogReportDialog(message) {
  logReportDialog.update((state) => ({ ...state, busy: true, error: '' }))
  try {
    const result = await submitLogReport(await buildLogReport(message))
    try {
      localStorage.setItem(LAST_REPORT_CODE_KEY, result.reportCode)
    } catch {}
    logReportDialog.update((state) => ({
      ...state,
      busy: false,
      reportCode: result.reportCode,
      lastReportCode: result.reportCode,
    }))
    showToast('日志上报成功', { type: 'success' })
  } catch (error) {
    logReportDialog.update((state) => ({
      ...state,
      busy: false,
      error: error?.message || '日志上报失败，请稍后重试。',
    }))
  }
}
