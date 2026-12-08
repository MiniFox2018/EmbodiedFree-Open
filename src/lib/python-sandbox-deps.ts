/**
 * OS process / kernel-thread / POSIX-only stdlib modules that cannot spawn
 * native processes or threads inside single-threaded browser WebAssembly.
 */
const OS_RUNTIME_ONLY_IMPORTS = new Set([
  'subprocess',
  'multiprocessing',
  'threading',
  'concurrent',
  'pty',
  'termios',
  'fcntl',
  'resource',
  'mmap',
  'socketserver',
]);

/**
 * Heavy native C++ / CUDA / ROS 2 / Robot SDK packages or OS process/thread
 * modules that cannot run inside browser WebAssembly (Pyodide).
 */
const NATIVE_ONLY_IMPORTS = new Set([
  ...OS_RUNTIME_ONLY_IMPORTS,
  'ros2',
  'rclpy',
  'rospy',
  'geometry_msgs',
  'sensor_msgs',
  'std_msgs',
  'nav_msgs',
  'tf2_ros',
  'moveit',
  'torch',
  'torchvision',
  'torchaudio',
  'isaacsim',
  'isaaclab',
  'omni',
  'pxr',
  'warp',
  'mujoco',
  'mjx',
  'brax',
  'jax',
  'flax',
  'optax',
  'cv2',
  'open3d',
  'pinocchio',
  'pink',
  'casadi',
  'crocoddyl',
  'lerobot',
  'transformers',
  'peft',
  'trl',
  'bitsandbytes',
  'vllm',
  'accelerate',
  'datasets',
  'safetensors',
  'huggingface_hub',
  'openai',
  'anthropic',
  'fastapi',
  'uvicorn',
  'flask',
  'django',
  'requests',
  'httpx',
  'aiohttp',
  'sqlalchemy',
  'gymnasium',
  'gym',
  'stable_baselines3',
  'ray',
  'serial',
  'can',
  'usb',
  'psutil',
  'docker',
  'kubernetes',
  'pytest',
  'curobo',
]);

export function formatNativeDepsBadge(deps: string[]): {
  shortText: string;
  tooltip: string;
} {
  const shown = deps.slice(0, 2).join(', ');
  const allOsOnly =
    deps.length > 0 && deps.every((d) => OS_RUNTIME_ONLY_IMPORTS.has(d));
  if (allOsOnly) {
    return {
      shortText: `需本地系统进程/线程终端 (${shown})`,
      tooltip: `该代码演示操作系统多进程、原生多线程或子进程调度（${deps.join(', ')}），浏览器单线程 WASM 沙箱不支持 fork/pthreads，请复制到本地 Python 3.10+ 终端运行`,
    };
  }
  return {
    shortText: `需本地真机/GPU 环境 (${shown})`,
    tooltip: `该代码片段依赖原生 C++/CUDA/真机通信库（${deps.join(', ')}），需在本地 Python / Docker / GPU 环境运行`,
  };
}

/**
 * Detect whether a Python snippet imports native/GPU/ROS/network libraries
 * that require a local machine or GPU container rather than browser WASM.
 */
export function detectNativePythonDeps(code: string): string[] {
  const found = new Set<string>();
  const lines = code.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(/^\s*(?:>>>|\.\.\.)\s?/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const fromMatch = line.match(/^from\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
    if (fromMatch) {
      if (NATIVE_ONLY_IMPORTS.has(fromMatch[1])) found.add(fromMatch[1]);
      continue;
    }
    const importMatch = line.match(/^import\s+(.+)$/);
    if (importMatch) {
      const clauses = importMatch[1].split('#')[0].split(',');
      for (const clause of clauses) {
        const rootPkg = clause.trim().split(/[\s.]/)[0];
        if (rootPkg && NATIVE_ONLY_IMPORTS.has(rootPkg)) {
          found.add(rootPkg);
        }
      }
    }
  }
  return Array.from(found);
}
