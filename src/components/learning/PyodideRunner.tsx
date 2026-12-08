'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Play,
  RotateCcw,
  Square,
  Terminal,
  X,
} from 'lucide-react';

const PYODIDE_VERSION = '0.27.2';
const PYODIDE_CDN_MIRRORS = [
  `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`,
  `https://fastly.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`,
  `https://unpkg.com/pyodide@${PYODIDE_VERSION}/`,
];
const EXECUTION_TIMEOUT_MS = 25_000;

import {
  detectNativePythonDeps,
  formatNativeDepsBadge,
} from '@/lib/python-sandbox-deps';

export { detectNativePythonDeps, formatNativeDepsBadge };

function isReplTranscript(rawCode: string): boolean {
  return rawCode
    .split(/\r?\n/)
    .some((l) => /^\s*>>>(\s|$)/.test(l));
}

/**
 * Normalize interactive REPL snippets (`>>> expr`) into runnable Python lines
 * if the block is formatted as a REPL transcript, stripping session-closing `exit()`/`quit()`.
 */
function normalizeReplCode(rawCode: string): string {
  const lines = rawCode.replace(/\r\n/g, '\n').split('\n');
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return rawCode;

  if (!isReplTranscript(rawCode)) return rawCode;

  const extracted: string[] = [];
  for (const line of lines) {
    if (/^\s*>>>\s?/.test(line)) {
      const clean = line.replace(/^\s*>>>\s?/, '');
      if (!/^\s*(?:exit|quit)\s*\(\s*\)\s*(?:#.*)?$/.test(clean)) {
        extracted.push(clean);
      }
    } else if (/^\s*\.\.\.\s?/.test(line)) {
      extracted.push(line.replace(/^\s*\.\.\.\s?/, ''));
    }
  }
  return extracted.length > 0 ? extracted.join('\n') : rawCode;
}

const IMPORT_TO_PYODIDE_PKG: Record<string, string> = {
  numpy: 'numpy',
  scipy: 'scipy',
  pandas: 'pandas',
  yaml: 'pyyaml',
  sklearn: 'scikit-learn',
  matplotlib: 'matplotlib',
  seaborn: 'seaborn',
  PIL: 'pillow',
  networkx: 'networkx',
  sympy: 'sympy',
};

function detectPyodidePackages(code: string): string[] {
  const pkgs = new Set<string>();
  const re = /^\s*(?:import|from)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    const mapped = IMPORT_TO_PYODIDE_PKG[m[1]];
    if (mapped) pkgs.add(mapped);
  }
  return Array.from(pkgs);
}

interface WorkerRunResult {
  id: number;
  type: 'status' | 'executing' | 'done' | 'error';
  message?: string;
  stdout?: string;
  stderr?: string;
  figures?: string[];
  resultRepr?: string;
  durationMs?: number;
  error?: string;
}

const LOAD_TIMEOUT_MS = 60_000;
const IDLE_WORKER_TTL_MS = 180_000;

let sharedWorker: Worker | null = null;
let sharedWorkerUrl: string | null = null;
let requestIdCounter = 0;
let activeWorkerReqId: number | null = null;
let mountedRunnerCount = 0;
let idleWorkerTimer: number | null = null;
const workerAbortListeners = new Map<number, (reason: string) => void>();

const PYTHON_SANDBOX_WRAPPER = [
  'import ast, asyncio as _agy_asyncio, base64, builtins, io, json, os, sys, traceback',
  'from pyodide.code import eval_code_async',
  'os.environ.setdefault("MPLBACKEND", "AGG")',
  'os.environ.setdefault("PAGER", "cat")',
  'class _BoundedIO(io.StringIO):',
  '    def __init__(self, limit=120000):',
  '        super().__init__()',
  '        self._limit = limit',
  '        self._count = 0',
  '        self._capped = False',
  '    def write(self, s):',
  '        if not s or self._capped:',
  '            return len(s) if s else 0',
  '        rem = self._limit - self._count',
  '        if len(s) > rem:',
  '            super().write(s[:max(0, rem)] + "\\n...[输出过长已自动截断，请减少循环打印次数]...\\n")',
  '            self._count = self._limit',
  '            self._capped = True',
  '            return len(s)',
  '        self._count += len(s)',
  '        return super().write(s)',
  'async def _agy_to_thread(func, /, *args, **kwargs):',
  '    await _agy_asyncio.sleep(0)',
  '    return func(*args, **kwargs)',
  '_agy_asyncio.to_thread = _agy_to_thread',
  '_stdout_buf = _BoundedIO()',
  '_stderr_buf = _BoundedIO()',
  '_figures_b64 = []',
  '_orig_stdout, _orig_stderr, _orig_input = sys.stdout, sys.stderr, builtins.input',
  'def _sandbox_input(prompt=""):',
  '    if prompt:',
  '        _stdout_buf.write(str(prompt))',
  '    raise RuntimeError("浏览器沙箱不支持阻塞式 input() 交互输入，请直接将测试值赋给变量后运行。")',
  'class _AsyncioRunBridge(ast.NodeTransformer):',
  '    def __init__(self):',
  '        self.rewritten = False',
  '    def visit_FunctionDef(self, node):',
  '        return node',
  '    def visit_AsyncFunctionDef(self, node):',
  '        return node',
  '    def visit_ClassDef(self, node):',
  '        return node',
  '    def visit_Call(self, node):',
  '        self.generic_visit(node)',
  '        if (isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name) and node.func.value.id == "asyncio" and node.func.attr == "run" and len(node.args) >= 1):',
  '            self.rewritten = True',
  '            return ast.copy_location(ast.Await(value=node.args[0]), node)',
  '        return node',
  'sys.stdout = _stdout_buf',
  'sys.stderr = _stderr_buf',
  'builtins.input = _sandbox_input',
  'try:',
  '    _ns = {"__name__": "__main__"}',
  '    _tree = ast.parse(__user_code__, filename="<embodied_sandbox.py>", mode="exec")',
  '    _bridge = _AsyncioRunBridge()',
  '    _tree = _bridge.visit(_tree)',
  '    if _bridge.rewritten:',
  '        ast.fix_missing_locations(_tree)',
  '    if __is_repl__:',
  '        for _node in _tree.body:',
  '            _stmt_mod = ast.Module(body=[_node], type_ignores=[])',
  '            _val = await eval_code_async(ast.unparse(_stmt_mod), globals=_ns, filename="<embodied_sandbox.py>")',
  '            if isinstance(_node, ast.Expr) and _val is not None:',
  '                print(repr(_val))',
  '    else:',
  '        _src_to_run = ast.unparse(_tree) if _bridge.rewritten else __user_code__',
  '        _last_val = await eval_code_async(_src_to_run, globals=_ns, filename="<embodied_sandbox.py>")',
  '        if _tree.body and isinstance(_tree.body[-1], ast.Expr) and _last_val is not None:',
  '            print(repr(_last_val))',
  'except SystemExit as _se:',
  '    if _se.code not in (None, 0):',
  '        _stderr_buf.write(f"SystemExit: {_se.code}\\n")',
  'except Exception:',
  '    traceback.print_exc(file=_stderr_buf)',
  'finally:',
  '    if "matplotlib.pyplot" in sys.modules:',
  '        try:',
  '            import matplotlib.pyplot as _plt',
  '            for _fnum in _plt.get_fignums():',
  '                _fbuf = io.BytesIO()',
  '                _plt.figure(_fnum).savefig(_fbuf, format="png", bbox_inches="tight", dpi=120)',
  '                _figures_b64.append(base64.b64encode(_fbuf.getvalue()).decode("ascii"))',
  '            _plt.close("all")',
  '        except Exception:',
  '            pass',
  '    sys.stdout = _orig_stdout',
  '    sys.stderr = _orig_stderr',
  '    builtins.input = _orig_input',
  '    _ns.clear()',
  'json.dumps({"stdout": _stdout_buf.getvalue(), "stderr": _stderr_buf.getvalue(), "figures": _figures_b64})',
].join('\n');

function buildWorkerSource(mirrors: string[]): string {
  return `
const MIRRORS = ${JSON.stringify(mirrors)};
const PYTHON_WRAPPER = ${JSON.stringify(PYTHON_SANDBOX_WRAPPER)};
let pyodideReadyPromise = null;

async function ensurePyodide(postStatus) {
  if (!pyodideReadyPromise) {
    pyodideReadyPromise = (async () => {
      let lastErr = null;
      for (let i = 0; i < MIRRORS.length; i++) {
        const indexUrl = MIRRORS[i];
        postStatus(i === 0
          ? '正在从 CDN 按需加载 Pyodide WASM 内核 (首次约 2–5 秒)...'
          : '主 CDN 响应超时，正在自动切换备用镜像源 (' + (i + 1) + '/' + MIRRORS.length + ')...');
        try {
          if (typeof self.loadPyodide !== 'function') {
            importScripts(indexUrl + 'pyodide.js');
          }
          const py = await self.loadPyodide({ indexURL: indexUrl });
          return py;
        } catch (err) {
          lastErr = err;
        }
      }
      pyodideReadyPromise = null;
      throw new Error('CDN_UNREACHABLE: ' + (lastErr && lastErr.message ? lastErr.message : String(lastErr)));
    })();
  }
  return pyodideReadyPromise;
}

let runQueue = Promise.resolve();

async function handleWorkerRequest(event) {
  const { id, code, packages, isRepl } = event.data || {};
  const postStatus = (message) => self.postMessage({ id, type: 'status', message });

  try {
    const pyodide = await ensurePyodide(postStatus);

    if (Array.isArray(packages) && packages.length > 0) {
      postStatus('正在加载科学计算依赖包 (' + packages.join(', ') + ')...');
      await pyodide.loadPackage(packages);
    }

    try {
      await pyodide.loadPackagesFromImports(code);
    } catch {
      // Ignore optional or stdlib import resolution warnings; Python runtime will report real ImportError
    }

    self.postMessage({ id, type: 'executing' });
    postStatus('正在执行 Python 代码...');
    const t0 = performance.now();

    pyodide.globals.set('__user_code__', code);
    pyodide.globals.set('__is_repl__', Boolean(isRepl));
    const jsonOut = await pyodide.runPythonAsync(PYTHON_WRAPPER);
    try {
      pyodide.globals.delete('__user_code__');
    } catch {}

    const durationMs = Math.round((performance.now() - t0) * 10) / 10;
    const parsed = JSON.parse(jsonOut);
    self.postMessage({
      id,
      type: 'done',
      stdout: parsed.stdout || '',
      stderr: parsed.stderr || '',
      figures: Array.isArray(parsed.figures) ? parsed.figures : [],
      resultRepr: '',
      durationMs,
    });
  } catch (err) {
    const rawMsg = err && err.message ? err.message : String(err);
    self.postMessage({
      id,
      type: 'error',
      error: rawMsg,
    });
  }
}

self.onmessage = (event) => {
  runQueue = runQueue.then(() => handleWorkerRequest(event)).catch(() => {});
};
`;
}

function getOrCreateWorker(): Worker {
  if (sharedWorker) return sharedWorker;
  const blob = new Blob([buildWorkerSource(PYODIDE_CDN_MIRRORS)], {
    type: 'application/javascript',
  });
  sharedWorkerUrl = URL.createObjectURL(blob);
  sharedWorker = new Worker(sharedWorkerUrl);
  return sharedWorker;
}

function resetSharedWorker(abortReason?: string) {
  if (idleWorkerTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(idleWorkerTimer);
    idleWorkerTimer = null;
  }
  activeWorkerReqId = null;
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
  if (sharedWorkerUrl) {
    URL.revokeObjectURL(sharedWorkerUrl);
    sharedWorkerUrl = null;
  }
  if (abortReason && workerAbortListeners.size > 0) {
    const pending = [...workerAbortListeners.values()];
    workerAbortListeners.clear();
    for (const notify of pending) {
      notify(abortReason);
    }
  }
}

export interface PyodideRunnerProps {
  initialCode: string;
  autoRunOnMount?: boolean;
  onClose?: () => void;
  onRunSuccess?: () => void;
}

export function PyodideRunner({
  initialCode,
  autoRunOnMount = true,
  onClose,
  onRunSuccess,
}: PyodideRunnerProps) {
  const isReplMode = isReplTranscript(initialCode);
  const normalizedInitial = normalizeReplCode(initialCode);
  const [editedCode, setEditedCode] = useState(normalizedInitial);
  const [running, setRunning] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [stdout, setStdout] = useState<string>('');
  const [stderr, setStderr] = useState<string>('');
  const [figures, setFigures] = useState<string[]>([]);
  const [infraError, setInfraError] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [hasRunOnce, setHasRunOnce] = useState(false);

  const activeRunCleanupRef = useRef<(() => void) | null>(null);
  const onRunSuccessRef = useRef(onRunSuccess);
  onRunSuccessRef.current = onRunSuccess;

  useEffect(() => {
    setEditedCode(normalizeReplCode(initialCode));
  }, [initialCode]);

  const executeCode = useCallback((sourceCode: string) => {
    if (activeRunCleanupRef.current) {
      activeRunCleanupRef.current();
      activeRunCleanupRef.current = null;
    }

    if (typeof window !== 'undefined' && navigator.onLine === false) {
      setRunning(false);
      setStatusText(null);
      setHasRunOnce(true);
      setInfraError(
        '当前处于离线状态，无法首次拉取浏览器端 Pyodide WASM 运行时（cdn.jsdelivr.net）。请联网后重试，或复制代码到本地 Python 3.10+ 环境执行。'
      );
      return;
    }

    setRunning(true);
    setInfraError(null);
    setStdout('');
    setStderr('');
    setFigures([]);
    setDurationMs(null);
    setHasRunOnce(true);
    setStatusText('正在连接浏览器端 Python Web Worker 沙箱...');

    let worker: Worker;
    try {
      worker = getOrCreateWorker();
    } catch {
      setRunning(false);
      setStatusText(null);
      setInfraError('当前浏览器环境不支持 Web Worker 沙箱，请复制代码到本地运行。');
      return;
    }

    const reqId = ++requestIdCounter;
    activeWorkerReqId = reqId;
    const packages = detectPyodidePackages(sourceCode);

    let timeoutId = window.setTimeout(() => {
      cleanup(false);
      resetSharedWorker('并发沙箱任务因前序任务超时已重置，请点击「重新运行」。');
      setRunning(false);
      setStatusText(null);
      setInfraError(
        `加载运行时超时（超过 ${LOAD_TIMEOUT_MS / 1000} 秒），请检查网络连接后重试。`
      );
    }, LOAD_TIMEOUT_MS);

    function startExecutionWatchdog() {
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        cleanup(false);
        resetSharedWorker('并发沙箱任务因前序任务超时已重置，请点击「重新运行」。');
        setRunning(false);
        setStatusText(null);
        setInfraError(
          `执行超时（超过 ${EXECUTION_TIMEOUT_MS / 1000} 秒），已安全终止独立 Web Worker 以防死循环卡死页面。请检查循环终止条件后重新运行。`
        );
      }, EXECUTION_TIMEOUT_MS);
    }

    workerAbortListeners.set(reqId, (reason: string) => {
      cleanup(false);
      setRunning(false);
      setStatusText(null);
      setInfraError(reason);
    });

    function onMessage(ev: MessageEvent<WorkerRunResult>) {
      const msg = ev.data;
      if (!msg || msg.id !== reqId) return;

      if (msg.type === 'executing') {
        startExecutionWatchdog();
        return;
      }

      if (msg.type === 'status') {
        setStatusText(msg.message || '正在运行...');
        return;
      }

      cleanup(false);
      setRunning(false);
      setStatusText(null);

      if (msg.type === 'done') {
        setStdout(msg.stdout || '');
        setStderr(msg.stderr || '');
        setFigures(Array.isArray(msg.figures) ? msg.figures : []);
        setDurationMs(typeof msg.durationMs === 'number' ? msg.durationMs : 0);
        if (!msg.stderr) {
          onRunSuccessRef.current?.();
        }
      } else {
        const raw = msg.error || '未知运行错误';
        if (raw.includes('CDN_UNREACHABLE') || raw.includes('NetworkError') || raw.includes('Failed to execute')) {
          resetSharedWorker('无法连接 Pyodide CDN，沙箱已重置。');
          setInfraError(
            '无法连接 Pyodide CDN（cdn.jsdelivr.net），可能受限于当前网络环境或离线状态。您仍可复制上方代码在本地 Python 3.10+ 环境运行。'
          );
        } else {
          setInfraError(`沙箱运行时异常：${raw}`);
        }
      }
    }

    function onWorkerError() {
      cleanup(false);
      resetSharedWorker('Pyodide Web Worker 异常退出，请重新运行。');
      setRunning(false);
      setStatusText(null);
      setInfraError(
        'Pyodide Web Worker 初始化失败（请检查网络能否访问 cdn.jsdelivr.net），建议复制代码在本地终端运行。'
      );
    }

    function cleanup(terminateIfRunning = true) {
      window.clearTimeout(timeoutId);
      workerAbortListeners.delete(reqId);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onWorkerError);
      activeRunCleanupRef.current = null;
      if (activeWorkerReqId === reqId) {
        activeWorkerReqId = null;
        if (terminateIfRunning) {
          // Terminate immediately if unmounted mid-execution so infinite loops never spin CPU or block queue
          resetSharedWorker('前序实验面板已关闭，沙箱已重建，请点击「重新运行」。');
        }
      }
    }

    activeRunCleanupRef.current = () => cleanup(true);
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onWorkerError);
    worker.postMessage({ id: reqId, code: sourceCode, packages, isRepl: isReplMode });
  }, [isReplMode]);

  const handleStop = useCallback(() => {
    if (activeRunCleanupRef.current) {
      activeRunCleanupRef.current();
    } else {
      resetSharedWorker('沙箱已手动重置，请重新运行。');
    }
    setRunning(false);
    setStatusText(null);
    setInfraError('已手动中止 Web Worker 进程并重建干净沙箱。');
  }, []);

  const handleReset = useCallback(() => {
    const clean = normalizeReplCode(initialCode);
    setEditedCode(clean);
    executeCode(clean);
  }, [initialCode, executeCode]);

  useEffect(() => {
    mountedRunnerCount += 1;
    if (idleWorkerTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(idleWorkerTimer);
      idleWorkerTimer = null;
    }
    if (autoRunOnMount) {
      executeCode(normalizedInitial);
    }
    return () => {
      if (activeRunCleanupRef.current) {
        activeRunCleanupRef.current();
      }
      mountedRunnerCount = Math.max(0, mountedRunnerCount - 1);
      if (mountedRunnerCount === 0 && sharedWorker && typeof window !== 'undefined') {
        idleWorkerTimer = window.setTimeout(() => {
          idleWorkerTimer = null;
          if (mountedRunnerCount === 0 && activeWorkerReqId === null) {
            resetSharedWorker();
          }
        }, IDLE_WORKER_TTL_MS);
      }
    };
  }, [autoRunOnMount, executeCode, normalizedInitial]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!running) executeCode(editedCode);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = editedCode.slice(0, start) + '    ' + editedCode.slice(end);
      setEditedCode(next);
      requestAnimationFrame(() => {
        target.selectionStart = start + 4;
        target.selectionEnd = start + 4;
      });
    }
  }

  const isModified = editedCode !== normalizedInitial;

  return (
    <div className="border-t-2 border-[#1C1F26] bg-[#0F141F] text-[#FAF5E8]">
      {/* Sandbox Control Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#1B2333] px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1C1F26] bg-[#007F83] px-2.5 py-0.5 font-mono text-[11px] font-black uppercase text-white">
            <Terminal className="h-3 w-3 text-[#FFB800]" />
            <span>PYODIDE_WASM // 浏览器隔离沙箱</span>
          </span>
          {durationMs !== null && !running && (
            <span className="rounded-full border border-[#38B5B0]/40 bg-[#0F141F] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#5EEAD4]">
              ⏱ 耗时 {durationMs} ms
            </span>
          )}
          {isModified && (
            <span className="rounded-full border border-[#FFB800]/50 bg-[#FFB800]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#FFB800]">
              已修改实验参数
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {running ? (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FF5A26] px-3 py-1 font-mono text-xs font-black text-white transition hover:opacity-90"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>中止运行</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => executeCode(editedCode)}
              title="重新执行下方编辑器中的代码 (Ctrl/⌘ + Enter)"
              className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#38B5B0] px-3 py-1 font-mono text-xs font-black text-[#11141B] transition hover:bg-[#FFB800]"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>重新运行</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReset}
            disabled={!isModified || running}
            title="一键重置回讲义原始代码并重新运行"
            className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-[#101622] px-2.5 py-1 font-mono text-xs font-bold text-[#FAF5E8] transition hover:border-[#FFB800] hover:text-[#FFB800] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>重置原代码</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="收起在线沙箱面板"
              title="收起在线沙箱面板"
              className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-[#101622] px-2 py-1 font-mono text-xs font-bold text-[#FAF5E8]/80 transition hover:bg-[#FF5A26] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Editable Experiment Code Area */}
      <div className="border-b border-white/10 p-3">
        <div className="mb-1.5 flex items-center justify-between font-mono text-[11px] text-[#FAF5E8]/60">
          <span>✎ 可直接修改下方参数、关节角或矩阵数值并点击「重新运行」（支持 Ctrl/⌘ + Enter）：</span>
          <span>Python 3.12 (WASM)</span>
        </div>
        <textarea
          aria-label="Python 在线实验代码编辑器"
          value={editedCode}
          onChange={(e) => setEditedCode(e.target.value)}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          rows={Math.min(18, Math.max(4, editedCode.split('\n').length))}
          className="w-full resize-y rounded-xl border border-white/15 bg-[#141A29] p-3 font-mono text-[12.5px] leading-5 text-[#FAF5E8] focus:border-[#38B5B0] focus:outline-none sm:text-[13px]"
        />
      </div>

      {/* Googie Industrial Terminal Output */}
      <div className="p-3.5">
        <div className="mb-1.5 font-mono text-[11px] font-black uppercase tracking-wider text-[#FFB800]">
          ✦ TERMINAL_OUTPUT // 实验终端输出
        </div>

        {running && (
          <div className="flex items-center gap-2 rounded-xl border border-[#38B5B0]/30 bg-[#141C2B] px-3.5 py-3 font-mono text-xs font-bold text-[#5EEAD4]">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            <span>{statusText || '正在执行...'}</span>
          </div>
        )}

        {!running && infraError && (
          <div className="flex items-start gap-2 rounded-xl border border-[#FF5A26] bg-[#2A1617] px-3.5 py-2.5 font-mono text-xs leading-relaxed text-[#FFD1C2]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF5A26]" />
            <span>{infraError}</span>
          </div>
        )}

        {!running && !infraError && hasRunOnce && (
          <div className="space-y-2.5 rounded-xl border border-white/15 bg-[#0A0E17] p-3 font-mono text-xs leading-6">
            {stdout ? (
              <pre className="overflow-x-auto whitespace-pre-wrap break-words text-[#E2F8F5]">
                {stdout}
              </pre>
            ) : !stderr && figures.length === 0 ? (
              <div className="text-[#FAF5E8]/50">
                （代码执行完毕，无标准输出内容。可添加 <code className="text-[#FFB800]">print(...)</code> 查看中间变量结果）
              </div>
            ) : null}

            {figures.length > 0 && (
              <div className="space-y-2 border-t border-white/10 pt-2">
                {figures.map((b64, idx) => (
                  <img
                    key={idx}
                    src={`data:image/png;base64,${b64}`}
                    alt={`Matplotlib 实验图表 #${idx + 1}`}
                    className="max-h-96 rounded-xl border border-white/20 bg-white p-1.5"
                  />
                ))}
              </div>
            )}

            {stderr && (
              <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-[#FF5A26]/30 pt-2 text-[#FF8A65]">
                {stderr}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
