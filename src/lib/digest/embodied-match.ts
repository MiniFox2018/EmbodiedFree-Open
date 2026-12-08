import type { TechDomain } from '@/lib/types';

/* ============================================================================
 * Embodied AI & Humanoid Robotics Spotlight Matcher (DigestHub + EmbodiedFree)
 * Pure TypeScript / client-safe helper with zero Node built-in dependencies.
 * ============================================================================ */

const EMBODIED_STRONG_RE =
  /具身智能|具身大模型|具身大脑|物理\s*AI|人形机器人|仿人机器人|双足机器人|足式机器人|四足机器人|机器狗|机械臂|双臂机器人|灵巧手|遥操作|全身控制|触觉传感|视触觉|软体机器人|医疗机器人|连续体机器人|外骨骼|机器人(?:操作系统|大模型|基础模型|世界模型|控制|抓取|操作|拣选|导航|运动|训练|仿真|基准|数据集|竞赛|本体|关节|学习|硬件|运动学|动力学)|\b(?:embodied\s*(?:ai|intelligence|agent|agents|robotics|bench|vla|policy|policies|foundation|navigation|reasoning|manipulation|world\s*models?)|physical\s*(?:ai|intelligence)|humanoid(?:\s*robots?)?|quadruped(?:al)?(?:\s*robots?)?|legged\s*(?:robots?|locomotion)|biped(?:al)?\s*(?:robots?|locomotion|parkour|walking|control|gait)|centroidal\s+mpc|science\s+robotics|ieee\/rsj\s+iros|iros\s+\d{4}|icra\s+\d{4}|corl\s+\d{4}|dexterous\s*(?:hand|hands|manipulation|grasping|teleop|tool\s*use)|loco-manipulation|mobile\s*manipulation|bimanual\s*manipulation|egocentric\s*manipulation|contact[- ]rich\s*manipulation|in[- ]hand\s*manipulation|(?:autonomous|simulated|teleoperated)\s+manipulation|deformable\s+(?:linear\s+)?object\s+manipulation|visuotactile|tactile\s+(?:gripper|hand|sensing|sensor|manipulation|driven|guided)|exoskeletons?|exosuits?|world[- ]action\s+models?|robot(?:ic|s)?\s*(?:learning|manipulation|grasping|locomotion|navigation|control|perception|foundation|surgery|arm|arms|hand|hands|micromanipulator|simulation|simulator|simulators|policy|policies|dataset|datasets|benchmark|benchmarks|autonomy|teleop|teleoperation|pick[- ]and[- ]place|assembly|world\s*models?|behaviour|behavior|task\s+planning|training|deployment|hardware|software|compan(?:y|ies)|startups?|industry|cell|cells|pruning|physiotherapy|swab)|robotics\s+(?:compan(?:y|ies)|startups?|data|research|lab|labs|industry|platform|software|hardware|engineering|community|foundation)|(?:for|in)\s+robotics|pick[- ]and[- ]place\s*(?:simulation|robot|manipulation|policy|task)|simready|soft\s*robots?|continuum\s*robots?|teleoperation|vla|openvla|vision-language-action|visuomotor|action\s*chunk(?:ing)?|diffusion\s*policy|whole-body\s+(?:[\w-]+\s+)?control|footstep\s*planning|capturability|sim-to-real|sim2real|real-to-sim|lerobot|ros\s*2?|moveit\s*2?|curobo|foundationpose|isaac\s*(?:sim|lab|gym)|mujoco|mjx|robocasa|maniskill|libero|roboeval|mobile\s*aloha|gr00t|openpi|pi0|robobrain|lingbot(?:[- ](?:vla|touch|world))?|praxis-1|unitree|agibot|galbot|galaxea|figure\s*(?:01|02|03|ai)|boston\s*dynamics|stretch\s*robot|serve\s*robotics|1x\s*technologies|apptronik|agility\s*robotics|skild\s*ai|urdf|mjcf)\b|π0/i;

const EMBODIED_CONTEXT_GENERIC_RE =
  /世界模型|动作生成|三维场景图|状态估计|因子图|模仿学习|视觉惯性里程计|\b(?:world\s*models?|motion\s*generation|3d\s*scene\s*graphs?|visual-inertial\s*(?:slam|odometry)|factor\s*graphs?|imitation\s*learning)\b/i;

const EMBODIED_PHYSICAL_CONTEXT_RE =
  /具身|机器人|机械臂|灵巧手|四足|双足|人形|真机|遥操作|抓取|步态|全身控制|外骨骼|\b(?:robot|robotics|robotic|embodied|humanoid|quadruped|biped|legged|manipulat(?:ion|or|ors)|locomotion|gripper|dexterous|teleop|teleoperation|actuator|exoskeleton|exosuit|mujoco|isaac\s*(?:sim|lab|gym)|lerobot|ros\s*2?|urdf|mjcf|gr00t|sim-to-real|sim2real)\b/i;

const MEDIA_GEN_ONLY_NOISE_RE =
  /影视|电影|短剧|漫剧|动漫|文生视频|游戏角色动画|票房|\b(?:video\s+world\s+models?|streaming\s+world\s+models?|interactive\s+generation)\b/i;

const GAME_OR_AVATAR_NOISE_RE =
  /\b(?:game\s+agents?|video\s+games?|minecraft|esports|league\s+of\s+legends|dota\s*2|synchronized\s+speech\s+and\s+motion|co-speech\s+gesture|talking[- ]head|facial\s+animation|spacecraft\s+agents?)\b|电子游戏智能体|游戏外挂|游戏美术|数据标注|3D\s*标注|模型标注|外包标注|动作捕捉演员/i;

const NON_ROBOTICS_TITLE_ROLE_NOISE_RE =
  /游戏美术|数据标注|3D\s*标注|外包标注|平面设计|视频剪辑|电商美工|运营合伙人|销售经理|客服专员/i;

const ENTERPRISE_IT_OR_SPAM_NOISE_RE =
  /\b(?:p2p\s+lending|lending\s+software|patch\s+management|it\s+teams|tiktok\s+profile|social\s+platforms|bot\s+detection|distribution\s+center\s+building|metal\s+3d\s+printers?|additive\s+manufacturing|precision\s+agriculture|crop\s+intelligence|head[- ]mounted\s+devices?|text[- ]to[- ]cad|crm\s+software|erp\s+software|seo\s+agency|crypto\s+exchange|automated\s+billing|network\s+infrastructure|swept\s+disassembly|wall[- ]thickness\s+verification)\b/i;

const COURSE_PROMO_AD_RE =
  /(?:好课推荐|新课来袭|课程推荐|限量抢购|限时优惠|免费领课|训练营.*(?:上线|报名|抢购))/i;

const PURE_ROAD_DRIVING_NOISE_RE =
  /\b(?:autonomous\s+(?:driving|vehicles?|mobility|railcars?|trucks?|freight|racing)|self[- ]driving|end[- ]to[- ]end\s+(?:autonomous\s+)?driving|e2e[- ]ad|critical\s+driving|extrem\w*drive|highway\s+driving|off[- ]road\s+autonomous\s+driving|lane[- ](?:keeping|change|detection)|traffic\s+(?:sign|light|flow\s+prediction)|car[- ]following|freight\s+railcars?|driverless\s+(?:cars?|taxis?|vehicles?|shuttles?|trains?)|4d\s+(?:millimeter[- ]wave\s+)?radar|radar\s+3d\s+perception|radar\s+map\s+enhancement|stylead|autovla|fastrovervla)\b|自动驾驶|无人驾驶|智能驾驶|智驾|车道保持|交通标志识别|无人货运列车/i;

const PHYSICAL_ROBOT_HARDWARE_OVERRIDE_RE =
  /\b(?:humanoid|quadruped|legged\s+robot|biped(?:al)?\s+robot|dexterous\s+(?:hand|manipulation|grasping)|gripper|visuotactile|robot(?:ic)?\s+(?:arm|hand|manipulation)|bimanual|loco-manipulation|sim-to-real|sim2real|exoskeleton|exosuit)\b|真机|机械臂|人形机器人|四足机器人|双足机器人|灵巧手/i;

const TITLE_ROBOTICS_ANCHOR_RE =
  /具身|机器人|机械臂|灵巧手|人形|四足|双足|物理\s*AI|外骨骼|\b(?:embodied|physical\s*ai|humanoid|quadruped|robot|robots|robotic|robotics|vla|vision-language-action|lerobot|mujoco|isaac|exoskeleton|exosuit)\b/i;

const BIO_MED_NON_ROBOT_NOISE_RE =
  /\b(?:cancer|oncology|tumor|tumour|genomic|genomics|transcriptomics|rna-seq|protein\s*folding|drug\s*discovery|clinical\s*trial|pathology\s*slide|kinesthetic\s+illusions?)\b|肿瘤|癌症|基因测序|新药研发/i;

const WASH_TUTORIAL_TITLE_RE =
  /^(?:工业机器人|服务机器人|特种机器人)[：:]\s*核心原理、分类与应用$/;

const BROAD_FINANCE_OUTLET_RE =
  /\b(?:cnbc|techcrunch(?!\s+robotics)|mckinsey|visual\s+capitalist)\b/i;

const OFFTOPIC_ROUNDUP_TITLE_RE =
  /(?:新能源汽车|汽车|智能汽车|房地产|医药|生物医药|医疗健康|金融|证券|银行|保险|消费|零售|餐饮|影视|娱乐|游戏|电商|教培|能源|光伏|锂电|化工|半导体|手机|通信)行业摘要/i;

const GENERIC_DIGEST_ROUNDUP_RE =
  /潮流周刊|偷懒爱好者周刊|科技爱好者周刊|HelloGitHub\s*月刊|无限自然周刊|二丫讲梵|AI资讯日报/i;

const EMBODIED_NAME_RE =
  /(?:^|[^a-zA-Z0-9])(?:lerobot|humanoid|quadruped|embodied|mujoco|isaac[-_]?(?:sim|lab|gym)|unitree|ros2|openvla|robocasa|maniskill|openpi|urdf|mjcf)(?:$|[^a-zA-Z0-9])/i;

const EMBODIED_NOISE_RE =
  /(?:客服机器人|聊天机器人|对话机器人|自动回复机器人|微信机器人|群机器人|外呼机器人|电销机器人|扫地机器人|擦窗机器人|割草机器人|无人驾驶出租车|自动驾驶|电报频道|电报群|\btelegram\b|\brobotaxi\b|\bchatbot\b|\btrading\s*robots?\b|\bvacuum\s*robot\b|driver\s+assistance\s+system|robots\.txt|robot\s*framework|\bselenium\b|\bplaywright\b|\brpa\b|discord\s*bot|telegram\s*bot|slack\s*bot)/i;

const EMBODIED_CORE_OVERRIDE_RE =
  /具身|人形|四足|双足|灵巧手|机械臂|遥操作|\b(?:vla|openvla|lerobot|mujoco|isaac|unitree|agibot|humanoid|quadruped|ros\s*2?|urdf|mjcf|sim2real|sim-to-real)\b/i;

export function isEmbodiedMatch(title: string, text = '', sourceContext = ''): boolean {
  const cleanTitle = (title || '').trim();

  // Block generic introductory wash-posts or paid course advertisements
  if (WASH_TUTORIAL_TITLE_RE.test(cleanTitle) || COURSE_PROMO_AD_RE.test(cleanTitle)) {
    return false;
  }

  // Block non-robotics job titles (e.g. "游戏美术 3D 标注") unless the title itself is explicitly robotics/embodied
  if (
    NON_ROBOTICS_TITLE_ROLE_NOISE_RE.test(cleanTitle) &&
    !TITLE_ROBOTICS_ANCHOR_RE.test(cleanTitle)
  ) {
    return false;
  }

  // Block multi-bullet non-robotics industry digests (e.g. "新能源汽车行业摘要")
  // where a single passing mention in a 3,000-char car digest would otherwise trigger a false hit.
  if (
    OFFTOPIC_ROUNDUP_TITLE_RE.test(cleanTitle) &&
    !/机器人|具身|灵巧手|人形/.test(cleanTitle)
  ) {
    return false;
  }

  // Block generic multi-topic weekly newsletters unless the headline itself focuses on robotics/embodied AI
  if (
    GENERIC_DIGEST_ROUNDUP_RE.test(`${cleanTitle} ${sourceContext}`) &&
    !EMBODIED_STRONG_RE.test(cleanTitle) &&
    !EMBODIED_NAME_RE.test(cleanTitle)
  ) {
    return false;
  }

  // On broad finance/business outlets, require headline or lead paragraph (first 260 chars) to be about robotics/embodied AI
  if (BROAD_FINANCE_OUTLET_RE.test(sourceContext)) {
    const lead = `${cleanTitle} ${text.slice(0, 260)}`;
    if (!EMBODIED_STRONG_RE.test(lead) && !EMBODIED_NAME_RE.test(cleanTitle)) {
      return false;
    }
  }

  // Evaluate content ONLY (never sourceContext) so source names like "Robotics & Automation News"
  // cannot falsely qualify off-topic sponsored IT/fintech articles.
  const content = `${cleanTitle} ${text}`;

  // Block IT/fintech/social/CAD/agtech/headset spam unless the title explicitly names robotics/embodied AI
  if (
    ENTERPRISE_IT_OR_SPAM_NOISE_RE.test(content) &&
    !TITLE_ROBOTICS_ANCHOR_RE.test(cleanTitle)
  ) {
    return false;
  }

  // Block pure oncology/genomics/psychophysics papers unless physical robotics/teleop hardware is explicit
  if (
    BIO_MED_NON_ROBOT_NOISE_RE.test(content) &&
    !/\b(?:robot|robotic|robotics|surgical\s*robot|endoscop|catheter|microrobot|teleop|gripper|manipulator)\b|手术机器人|医疗机器人|微纳机器人|机械臂|灵巧手/i.test(
      content
    )
  ) {
    return false;
  }

  // Block pure video-game VLA / game-art / data-labeling / digital-avatar / spacecraft agents without real robot hardware
  if (
    GAME_OR_AVATAR_NOISE_RE.test(content) &&
    !PHYSICAL_ROBOT_HARDWARE_OVERRIDE_RE.test(cleanTitle) &&
    !(
      PHYSICAL_ROBOT_HARDWARE_OVERRIDE_RE.test(content) &&
      !NON_ROBOTICS_TITLE_ROLE_NOISE_RE.test(cleanTitle) &&
      !/游戏美术|数据标注|3D\s*标注|外包标注|spacecraft\s+agents?/i.test(content)
    )
  ) {
    return false;
  }

  // Block pure highway/car/railcar autonomous driving & 4D radar papers unless physical embodied manipulation/legged hardware is present
  if (
    PURE_ROAD_DRIVING_NOISE_RE.test(content) &&
    !PHYSICAL_ROBOT_HARDWARE_OVERRIDE_RE.test(content)
  ) {
    return false;
  }

  const hasStrong = EMBODIED_STRONG_RE.test(content) || EMBODIED_NAME_RE.test(cleanTitle);
  const hasContextual =
    EMBODIED_CONTEXT_GENERIC_RE.test(content) &&
    EMBODIED_PHYSICAL_CONTEXT_RE.test(content) &&
    !MEDIA_GEN_ONLY_NOISE_RE.test(content) &&
    !GAME_OR_AVATAR_NOISE_RE.test(content);

  if (!hasStrong && !hasContextual) {
    return false;
  }
  if (EMBODIED_NOISE_RE.test(content) && !EMBODIED_CORE_OVERRIDE_RE.test(content)) {
    return false;
  }
  return true;
}

const SPOTLIGHT_TIER_S_RE =
  /具身智能|具身大模型|具身大脑|物理\s*AI|人形机器人|仿人机器人|四足机器人|双足机器人|灵巧手|视触觉|机械臂|全身控制|遥操作|\b(?:embodied\s*(?:ai|intelligence|agent|mind|manipulation|reasoning|world\s*models?)|physical\s*(?:ai|intelligence)|humanoid|quadruped(?:al)?|biped(?:al)?|legged\s*locomotion|vla|vision-language-action|world[- ]action\s*models?|dexterous|visuotactile|tactile\s*(?:gripper|hand|driven|guided|representation)|sim[- ]?to[- ]?real|sim2real|real[- ]to[- ]sim|whole[- ]body|loco[- ]manipulation|bimanual|egocentric\s+manipulation|teleoperation|lerobot|isaac\s*(?:sim|lab)|mujoco|genesis-world|openpi|gr00t|unitree|agibot|boston\s*dynamics|figure\s*(?:01|02|03|ai)|1x\s*technologies|physical\s*intelligence)\b|π0/i;

const SPOTLIGHT_TIER_A_RE =
  /机器人学习|模仿学习|抓取|操作策略|仿真|数据集|评测基准|\b(?:robot(?:ic)?\s*(?:manipulation|grasping|learning|world\s*models?|control|policy|policies|foundation|training|benchmark|dataset)|diffusion\s*policy|action\s*chunk|visuomotor|exoskeleton|exosuit|genie\s*sim|tactile|dexremo)\b/i;

const SPOTLIGHT_AUTHORITY_META_RE =
  /Science Robotics|Nature Machine Intelligence|T-RO|IJRR|CoRL|RSS\b|Humanoids|ICRA|灵巧触觉|数据集|综述|TechCrunch Robotics|Robohub|McKinsey|开源项目|GitHub 趋势/i;

const SPOTLIGHT_PERIPHERAL_RE =
  /\b(?:swab|endoscop\w*|millirobots?|underwater|asvs?|aerial\s+robots?|uav|physiotherapy|pruning|off[- ]road|drug\s+delivery|catheter|nasopharyngeal|arterial)\b/i;

/**
 * Ranks genuinely matched Embodied AI & Robotics items so flagship VLA / humanoid /
 * dexterous manipulation / tactile / sim-to-real items appear first in Spotlights & Today Hub.
 */
export function scoreEmbodiedSpotlight(title: string, text = '', meta = ''): number {
  const t = title || '';
  const body = (text || '').slice(0, 600);
  const m = meta || '';
  let score = 10;

  if (SPOTLIGHT_TIER_S_RE.test(t)) score += 36;
  else if (SPOTLIGHT_TIER_A_RE.test(t)) score += 20;
  else if (TITLE_ROBOTICS_ANCHOR_RE.test(t)) score += 12;

  if (SPOTLIGHT_TIER_S_RE.test(body)) score += 14;
  else if (SPOTLIGHT_TIER_A_RE.test(body)) score += 8;

  if (SPOTLIGHT_AUTHORITY_META_RE.test(m)) score += 10;
  if (SPOTLIGHT_PERIPHERAL_RE.test(`${t} ${body.slice(0, 220)}`)) score -= 14;

  return score;
}

const CORPORATE_NON_AI_NOISE_RE =
  /\b(?:ads?\s+delivery|ad\s+ranking|advertis(?:er|ing)\s+(?:system|platform|performance)|instagram\s+reels\s+ads|android\s+cuttlefish|cuttlefish\s+virtual\s+device|apple\s+tv\+|apple\s+arcade|apple\s+store\s+opens|major\s+league\s+soccer|mls\s+season|pride\s+edition|in\s+memoriam|staff\s+spotlight|alumni\s+reunion)\b|外卖大战|茶饮|咖啡大战|洗发水|商超零售|餐饮闭店|时尚奢品/i;

const REPO_META_OR_WRAPPER_NOISE_RE =
  /(?:^|\/)(?:\.github|[a-z0-9-]+\.github\.io|[a-z0-9-]+\.(?:ai|com|org|io))(?:$|[:\s])|(?:^|\/)(?:openai|anthropic|mistral|groq)[-_](?:python|node|java|go|ruby|dotnet|rust|php|swift|kotlin)(?:[-_]?sdk)?(?:$|[:\s])/i;

const FRONTIER_AI_SIGNAL_RE =
  /大模型|基座模型|多模态|世界模型|空间智能|智能体|强化学习|推理|微调|预训练|后训练|量化|注意力机制|长上下文|代码生成|沙箱|对齐|安全评测|算力|芯片|半导体|数据中心|开源模型|千问|混元|豆包|书生|智谱|\b(?:ai|artificial\s+intelligence|llm|llms|vlm|vlms|mllm|gpt(?:-\d[\w.-]*)?|o[134](?:-\w+)?|claude|gemini|qwen\w*|deepseek\w*|hunyuan\w*|llama[- ]?\d*|mistral|grok|minicpm\w*|internlm\w*|glm[- ]?\d*|kimi|minimax|stepfun|lfm\w*|flux|seedance|veomni|sora|veo|wan\d*|longcat\w*|codex|copilot|cursor|claude[- ]code|vllm|sglang|pytorch|cuda|triton|tensorrt|cudnn|cublas|cutlass|mlx|ollama|langchain|langgraph|llamaindex|browser[- ]use|mcp|model\s+context\s+protocol|agent|agents|agentic|computer[- ]use|sandbox|reasoning|chain[- ]of[- ]thought|reinforcement\s+learning|rlhf|grpo|post[- ]training|pre[- ]?training|fine[- ]?tuning|distill\w*|quantiz\w*|fp8|fp4|nvfp4|int4|awq|gguf|kv[- ]cache|attention|transformer|moe|mixture[- ]of[- ]experts|diffusion|autoregressive|multimodal|vision[- ]language|world\s+models?|spatial\s+intelligence|3d\s+(?:generation|reconstruction)|embedding|rag|eval|evals|benchmark|alignment|interpretability|mechanistic|red[- ]team|frontier\s+model|foundation\s+model|gpu|gpus|tpu|npu|blackwell|rubin|hopper|h100|h200|b200|gb200|nvlink|hbm\d*|wafer|tsmc|semiconductor|asic|datacenter|data\s+center|inference|throughput)\b/i;

const NATIVE_AI_PURE_FEED_RE =
  /\b(?:openai\.com|anthropic\.com|youtube\.com\/feeds\/videos\.xml|orgs\/qwenlm|qwenlm\.github\.io|orgs\/deepseek-ai|orgs\/tencent-hunyuan|orgs\/bytedance-seed|semianalysis\.com|pytorch\.org|together\.ai|ollama\.com|redwoodresearch\.org|blog\.ml\.cmu\.edu|artificial-intelligence2|research\.google|allenai\.org|orgs\/allenai|epochai\.substack\.com|arcprize\.org|sierra\.ai|answer\.ai|mistral\.ai|orgs\/mistralai|lmsys\.org|orgs\/lm-sys|blog\.vllm\.ai|vllm\.ai|modal\.com|cognition\.com|aisi\.gov\.uk|thinkingmachines\.ai|orgs\/nousresearch|orgs\/hao-ai-lab|orgs\/qwenaudio|orgs\/fireredteam|samaltman\.com|lilianweng\.github\.io|cursor\.com|repos\/anthropics\/claude-code|repos\/openai\/codex|repos\/vllm-project\/vllm|repos\/sgl-project\/sglang|repos\/langchain-ai\/langchain|repos\/run-llama\/llama_index|repos\/browser-use\/browser-use|orgs\/inclusionai|orgs\/openbmb|orgs\/xiaomimimo|orgs\/internlm|orgs\/flagopen|orgs\/moonshotai|orgs\/minimax-ai|orgs\/stepfun-ai|orgs\/mit-han-lab|orgs\/zai-org|orgs\/thudm|orgs\/sii-nex|metr\.org|orgs\/black-forest-labs|orgs\/xai-org|latent\.space|orgs\/meituan-longcat|orgs\/liquid4all)\b/i;

/**
 * Accepts genuine first-hand Foundation Model, AI Agent, Inference Engine & Semiconductor
 * releases/articles while filtering out corporate Ads/Retail/Android/DNS non-AI noise.
 */
export function isFrontierAiFirstHandMatch(
  title: string,
  text = '',
  sourceMeta = ''
): boolean {
  const cleanTitle = (title || '').trim();
  if (!cleanTitle) return false;

  if (REPO_META_OR_WRAPPER_NOISE_RE.test(cleanTitle)) {
    return false;
  }

  const lead = `${cleanTitle} ${(text || '').slice(0, 520)}`;
  if (
    CORPORATE_NON_AI_NOISE_RE.test(lead) &&
    !/\b(?:llm|gpt|claude|gemini|foundation\s+model|vla|robot|humanoid|apple\s+intelligence)\b|大模型|具身|机器人/i.test(
      cleanTitle
    )
  ) {
    return false;
  }

  if (NATIVE_AI_PURE_FEED_RE.test(sourceMeta)) {
    return true;
  }

  return FRONTIER_AI_SIGNAL_RE.test(lead);
}

export function inferTechDomain(title: string, text = ''): TechDomain {
  const full = `${title} ${text}`.toLowerCase();
  if (
    /\b(?:vla|openvla|vision-language-action|openpi|pi0|act|action\s*chunk(?:ing)?|diffusion\s*policy|gr00t|octo|rt-1|rt-2|rt-x|visuomotor|world\s*models?|world[- ]action\s*models?)\b|π0|具身大脑|具身大模型|视觉语言动作|(?:具身|物理|机器人).{0,10}世界模型|世界模型.{0,10}(?:具身|物理|机器人)/.test(
      full
    )
  ) {
    return 'VLA与具身大脑';
  }
  if (
    /\b(?:rl|reinforcement\s*learning|ppo|sac|ddpg|td3|locomotion|loco-manipulation|whole-body|wbc|mpc|model\s*predictive\s*control|parkour|gait|footstep|capturability|optimal\s*control|trajectory\s*optimization|impedance)\b|运控|运动控制|全身控制|强化学习|步态|轨迹优化|阻抗控制/.test(
      full
    )
  ) {
    return '运控与RL';
  }
  if (
    /\b(?:mujoco|mjx|isaac(?:\s*(?:sim|lab|gym))?|genesis|gazebo|pybullet|sapien|habitat|maniskill|robocasa|libero|sim2real|sim-to-real|real-to-sim|simulation|simulator|dataset|datasets|benchmark|benchmarks|teleop|teleoperation)\b|仿真|数据集|评测基准|遥操作数据/.test(
      full
    )
  ) {
    return '仿真与数据集';
  }
  if (
    /\b(?:humanoid|humanoids|quadruped|quadrupeds|unitree|optimus|figure\s*(?:01|02|03|ai)|actuator|actuators|tactile|dexterous|gripper|grippers|end-effector|exoskeleton|exosuit|dof|urdf|mjcf|hardware|bionic|soft\s*robot|continuum\s*robot)\b|灵巧手|本体|执行器|关节|电机|减速器|传感器|触觉|丝杠|自由度|软体机器人|外骨骼/.test(
      full
    )
  ) {
    return '本体与硬件';
  }
  if (
    /\b(?:ipo|funding|raises|valuation|commercialization|commercial|startup|startups|shutdown|acquires|acquisition|compan(?:y|ies)|market|industry|business|opportunities|services|betting\s+on\s+a\s+future)\b|融资|商业化|量产|估值|关停|招聘|出海|定价|离职|产业/.test(
      full
    )
  ) {
    return '产业与商业化';
  }
  if (/\b(?:physical\s*ai|embodied\s*(?:ai|intelligence|agent|mind))\b|物理\s*ai|具身智能/.test(full)) {
    return 'VLA与具身大脑';
  }
  // Covers \bros\s*2?\b, \bslam\b, \blerobot\b, 3D scene graphs, VIO, SDKs, middleware, and toolchains
  return '开源工程与工具';
}
