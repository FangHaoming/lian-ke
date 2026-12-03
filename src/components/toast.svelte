<script>
  import { onDestroy } from 'svelte'

  export let message = ''
  export let type = 'info'
  export let duration = 2800
  export let closable = true
  export let id = 0
  export let progress = null

  let visible = false
  let previousId = 0
  let timer

  $: if (id !== previousId) {
    previousId = id
    visible = Boolean(message)
    clearTimeout(timer)
    if (visible && duration > 0) timer = setTimeout(() => (visible = false), duration)
  }

  onDestroy(() => clearTimeout(timer))
</script>

{#if visible}
  <div class="toast-viewport" role="status" aria-live="polite">
    <div class:success={type === 'success'} class:error={type === 'error'} class="toast">
      <span class="toast-icon" aria-hidden="true">
        {type === 'success' ? '✓' : type === 'error' ? '!' : 'i'}
      </span>
      <div class="toast-body">
        <span>{message}</span>
        {#if progress}
          <div
            class="toast-progress"
            role="progressbar"
            aria-label="更新进度"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={progress.percent}
          >
            <span
              style={`width:${Math.max(0, Math.min(100, Number(progress.percent) || 0))}%`}
            ></span>
          </div>
          {#if progress.total > 0}
            <small class="toast-progress-label">
              {progress.completed} / {progress.total} 个资源
            </small>
          {/if}
        {/if}
      </div>
      {#if closable}
        <button
          class="toast-close"
          type="button"
          aria-label="关闭提示"
          on:click={() => (visible = false)}
        >
          ×
        </button>
      {/if}
    </div>
  </div>
{/if}
