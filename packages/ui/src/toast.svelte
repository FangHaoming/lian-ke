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
            <span style={`width:${Math.max(0, Math.min(100, Number(progress.percent) || 0))}%`}></span>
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

<style>
  .toast-viewport {
    position: fixed;
    z-index: 1000;
    top: calc(18px + env(safe-area-inset-top, 0px));
    left: 50%;
    width: min(460px, calc(100vw - 28px));
    transform: translateX(-50%);
    pointer-events: none;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 16px;
    border: 1px solid #405561;
    border-radius: 12px;
    background: #192630;
    color: #eaf2f4;
    box-shadow: 0 12px 30px #0008;
    font-size: 14px;
    line-height: 1.4;
    animation: toast-in 0.2s ease-out;
    pointer-events: auto;
  }
  .toast-body {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 7px;
  }
  .toast-progress {
    height: 5px;
    overflow: hidden;
    border-radius: 999px;
    background: #30424b;
  }
  .toast-progress > span {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: #b7f36a;
    transition: width 0.2s ease;
  }
  .toast-progress-label {
    color: #9fb2ba;
    font-size: 11px;
    line-height: 1;
  }
  .toast-close {
    width: 24px;
    height: 24px;
    margin-left: auto;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: #aebfc7;
    font-size: 22px;
    line-height: 1;
    cursor: pointer;
    flex: none;
  }
  .toast-close:hover,
  .toast-close:focus-visible {
    background: #2b414d;
    color: #eaf2f4;
  }
  .toast.success {
    color: #d5f5bc;
    background: #1c301f;
    border-color: #4a7040;
  }
  .toast.error {
    color: #ffd9dc;
    background: #382227;
    border-color: #70424a;
  }
  .toast-icon {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    flex: none;
    border-radius: 50%;
    background: #49606c;
    color: #fff;
    font-size: 13px;
    font-weight: 800;
  }
  .toast.success .toast-icon {
    background: #b7f36a;
    color: #14200a;
  }
  .toast.error .toast-icon {
    background: #f07d86;
    color: #321015;
  }
  @keyframes toast-in {
    from { opacity: 0; transform: translateY(-8px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @media (max-width: 760px) {
    .toast-viewport { top: calc(76px + env(safe-area-inset-top, 0px)); }
  }
  @media (max-width: 520px) {
    .toast { padding: 11px 13px; font-size: 13px; }
  }
</style>
