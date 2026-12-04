<script>
  import { createEventDispatcher } from 'svelte'

  export let open = false
  export let busy = false
  export let error = ''
  export let reportCode = ''
  export let lastReportCode = ''

  const dispatch = createEventDispatcher()
  let message = ''
  let copied = false

  $: if (!open) {
    message = ''
    copied = false
  }

  async function copyReportCode(code = reportCode) {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      copied = true
    } catch {
      const input = document.createElement('textarea')
      input.value = code
      input.setAttribute('readonly', '')
      input.style.position = 'fixed'
      input.style.opacity = '0'
      document.body.appendChild(input)
      input.select()
      copied = document.execCommand('copy')
      input.remove()
    }
  }
</script>

{#if open}
  <div class="dialog-backdrop" role="presentation" on:click|self={() => !busy && dispatch('close')}>
    <section
      class="dialog-card log-report-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="log-report-title"
    >
      <button
        class="dialog-close"
        type="button"
        aria-label="关闭"
        disabled={busy}
        on:click={() => dispatch('close')}
      >
        ×
      </button>
      {#if reportCode}
        <h2 id="log-report-title">问题已提交</h2>
        <p class="muted">感谢反馈，我们已经收到这次问题记录。</p>
        <p class="muted small">
          如果之后需要联系我们，请提供下面的反馈编号，方便我们找到对应记录。
        </p>
        <div class="log-report-code-label">反馈编号</div>
        <div class="log-report-code" aria-label="反馈编号">{reportCode}</div>
        <div class="log-report-success-actions">
          <button class="btn primary" type="button" on:click={() => copyReportCode()}>
            {copied ? '已复制' : '复制'}
          </button>
        </div>
      {:else}
        <h2 id="log-report-title">上报问题日志</h2>
        <p class="muted small">
          为了帮助我们排查问题，会发送最近一段匿名的应用运行记录；不会发送你的训练数据、密码或登录信息。
        </p>
        {#if lastReportCode}
          <div class="last-log-report">
            <span>上次上报编号</span>
            <code>{lastReportCode}</code>
            <button class="last-log-report-copy" type="button" on:click={() => copyReportCode(lastReportCode)}>
              {copied ? '已复制' : '复制'}
            </button>
          </div>
        {/if}
        <label class="field">
          问题描述（可选）
          <textarea
            rows="5"
            maxlength="4000"
            placeholder="请描述发生了什么、如何复现，以及你期望的结果"
            bind:value={message}
            disabled={busy}
          ></textarea>
        </label>
        {#if error}<p class="notice warning" role="alert">{error}</p>{/if}
        <div class="row log-report-actions">
          <button
            class="btn ghost"
            type="button"
            disabled={busy}
            on:click={() => dispatch('close')}
          >
            取消
          </button>
          <button
            class="btn primary"
            type="button"
            disabled={busy}
            on:click={() => dispatch('submit', { message })}
          >
            {busy ? '提交中……' : '提交日志'}
          </button>
        </div>
      {/if}
    </section>
  </div>
{/if}
