import { ResourceGroup } from './types';

/**
 * Curated external courses, 3D interactive benches, hardware BOMs, repos,
 * and seminars mapped cleanly across the 6-Stage 16-Lecture (`emb-01` .. `emb-16`) curriculum.
 */
export const EMBODIED_RESOURCE_GROUPS: Record<string, ResourceGroup[]> = {
  'emb-01': [
    {
      id: 'prog-and-3d-labs',
      label: '三大 3D 交互实验台与编程底座',
      intro:
        '先写程序并观察电路，再比较开发板的引脚与电平，最后用模拟器练习电机驱动和供电排障。',
      items: [
        {
          title: '第 1 步 · 接线与运行程序 · Learn Arduino',
          url: 'https://learn-arduino-red.vercel.app/zh/#blink',
          price: '免费 · 中文网页',
          duration: '先做第 2、4、10 课',
          recommended: true,
          summary:
            '依次练习 LED 数字输出、旋钮模拟输入和晶体管驱动直流电机。完整课程另有舵机、步进电机和超声波传感等练习。',
          tip: '在第 2 课切到原理图，找到限流电阻，并运行示例观察闪烁。对照代码里的两个 `delay()`，推算各改为 250 毫秒时的完整闪烁周期。',
        },
        {
          title: '第 2 步 · 认板与电平对照 · Robotics Lab',
          url: 'https://robotics-lab-app.vercel.app/#uno',
          price: '免费 · 网页版',
          duration: 'Uno R3 认板与跨板对照',
          recommended: true,
          summary:
            '先用 Find the part 认出 Uno 的主控，再打开引脚标签，找到电源引脚和 GND。站内也可拆装板卡、在工作台练习虚拟接线。',
          tip: '在 Compare 对照 Uno R3 与 ESP32 DevKit V1 的 5 V 和 3.3 V 逻辑电平，标出共地位置，并判断哪一路信号需要电平转换。',
        },
        {
          title: '第 3 步 · 电机驱动与供电排障 · Robotics Bench',
          url: 'https://robotics-engineer.vercel.app/#tb6612',
          secondaryUrl: {
            label: 'Fig. 06 · L298N',
            url: 'https://robotics-engineer.vercel.app/#l298n',
          },
          price: '免费 · 网页版',
          duration: 'Fig. 05、06、12',
          recommended: true,
          summary:
            '对照 Fig. 05 的 TB6612FNG 和 Fig. 06 的 L298N，观察驱动器压降与发热。再观察 Fig. 12 中的欠压重启。 [LM2596 供电实验](https://robotics-engineer.vercel.app/#lm2596)',
          tip: '记录电机负载上升时，哪一路电压先发生变化，以及控制板为什么会重启。',
        },
        {
          title: 'The Python Tutorial 官方教程（第 3–9 章）',
          url: 'https://docs.python.org/3/tutorial/',
          price: '免费',
          duration: '第 3–9 章精读',
          summary:
            '在撰写控制与仿真代码前快速刷完列表、循环、函数、模块、异常与类，结合 C++20 理解双语言工程分工。',
        },
      ],
    },
    {
      id: 'electrical-tools',
      label: '电气底层仿真、套件与焊接',
      intro:
        '⚠️ 安全提示：焊接保持通风与护目镜；锂电池必须选带保护板型号与专用充电器，切忌正负极短路。',
      items: [
        {
          title: 'Falstad Circuit Simulator & Tinkercad Circuits',
          url: 'https://www.falstad.com/circuit/',
          secondaryUrl: {
            label: 'Tinkercad 仿真',
            url: 'https://www.tinkercad.com/circuits',
          },
          price: '免费 · 网页版',
          summary:
            'Falstad 直观展示动态电流方向与电压着色；Tinkercad 集成虚拟面包板、虚拟 Arduino 与虚拟万用表，上电前提前抓出接线短路。',
        },
        {
          title: 'Velxio · 浏览器多板卡嵌入式与电路仿真器',
          url: 'https://github.com/davidmonterocrespo24/velxio',
          secondaryUrl: {
            label: '在线工作台 velxio.dev',
            url: 'https://velxio.dev',
          },
          price: '免费开源 · 网页版',
          summary:
            '开源浏览器端多架构微控制器与电路仿真器，支持 Arduino / ESP32 / STM32 / Raspberry Pi Pico 等多款开发板与 150+ 交互电子元件，无实体硬件即可编译运行底层驱动代码。',
        },
        {
          title: 'All About Circuits（六卷电子工程教材）& Afrotechmods',
          url: 'https://www.allaboutcircuits.com/textbook/',
          secondaryUrl: {
            label: 'Afrotechmods 视频',
            url: 'https://afrotechmods.com/tutorials/',
          },
          price: '免费',
          duration: '六卷手册 + 短视频',
          summary:
            'All About Circuits 是完整的开源电子教科书；Afrotechmods 按初/中/高分类，用短平快实操视频讲透电阻、电容、MOSFET 与二极管。',
        },
        {
          title: '《Make: Electronics》第 3 版（Charles Platt）',
          url: 'https://www.makershed.com/products/make-electronics-3rd-edition-print',
          price: '29.99 美元（纸质版参考价）',
          summary:
            '最受好评的零基础实验派教材，通过“故意烧毁可控元器件”建立对过流、过压物理极限的一手敬畏与直觉。',
        },
        {
          title: 'Adafruit 焊接规范 & SparkFun 万用表使用指南',
          url: 'https://learn.adafruit.com/adafruit-guide-excellent-soldering',
          secondaryUrl: {
            label: '万用表指南',
            url: 'https://learn.sparkfun.com/tutorials/how-to-use-a-multimeter',
          },
          price: '免费',
          summary:
            '行业标准焊接缺陷实拍图鉴（冷焊、虚焊、桥连）与万用表电压、电阻、大电流测试及保险丝更换教程。',
        },
      ],
      tables: [
        {
          title: '工作台入门套件、万用表与焊接装备采购清单',
          defaultOpen: false,
          columns: ['装备名称', '参考价格', '核心配置与推荐理由'],
          rows: [
            [
              '[Elegoo UNO R3 Super Starter Kit](https://www.elegoo.com/products/elegoo-uno-r3-super-starter-kit)',
              '42.99 美元',
              '性价比最高：含预焊 LCD、电源模块、电机与 22 课 PDF',
            ],
            [
              '[Elegoo UNO Basic Starter Kit](https://www.elegoo.com/products/elegoo-uno-basic-starter-kit)',
              '19.99 美元',
              '极低预算纯入门硬件起点',
            ],
            [
              '[SparkFun Inventor Kit v4.1.2](https://www.sparkfun.com/sparkfun-inventor-s-kit-v4-1-2.html)',
              '99.95 美元',
              '16 电路 + 5 个递进项目最终做成一台小车；不买套件也可免费读在线手册',
            ],
            [
              '[Adafruit 9205B+ 数字万用表](https://www.adafruit.com/product/2034)',
              '17.50 美元',
              '支持电压、最高 20 A 电流、通断蜂鸣、电阻与电容测量',
            ],
            [
              '[Pinecil V2 智能温控电烙铁](https://pine64.com/product/pinecil-smart-mini-portable-soldering-iron/)',
              '25.99 美元（社区）/ 35.99 美元（零售）',
              'USB-C PD 供电，开源温控固件，兼容 TS100 与 Hakko T12 烙铁头',
            ],
          ],
        },
      ],
    },
    {
      id: 'arduino-esp32',
      label: 'Arduino / ESP32 实时开发与选型',
      items: [
        {
          title: 'Paul McWhorter Arduino Lessons & Arduino 官方文档/Project Hub',
          url: 'https://toptechboy.com/arduino-lessons/',
          secondaryUrl: {
            label: 'Arduino Docs',
            url: 'https://docs.arduino.cc/learn/',
          },
          price: '免费',
          duration: '100+ 节课程',
          summary:
            'Paul McWhorter 100 多节慢节奏保姆级课；配合 [Built-in Examples](https://docs.arduino.cc/built-in-examples/) 与 6,000+ [Project Hub](https://projecthub.arduino.cc/) 实战灵感库。',
        },
        {
          title: 'Random Nerd Tutorials: Getting Started with ESP32',
          url: 'https://randomnerdtutorials.com/getting-started-with-esp32/',
          price: '免费',
          duration: '250+ 项目索引',
          summary:
            '覆盖几乎全部新手接线与串口报错排查方案，以及 Wi-Fi/BLE 与 WebSocket 控制实例。',
        },
        {
          title: 'ESP-IDF 官方编程指南 & Arduino ESP32 Core / DroneBot Hub',
          url: 'https://docs.espressif.com/projects/esp-idf/en/stable/esp32/get-started/index.html',
          secondaryUrl: {
            label: 'DroneBot ESP32',
            url: 'https://dronebotworkshop.com/esp32-2/',
          },
          price: '免费',
          spec: 'FreeRTOS 双核硬实时任务 · ESP-NOW / OTA',
          summary:
            '从 [Arduino ESP32 Core](https://docs.espressif.com/projects/arduino-esp32/en/latest/) 平滑过渡到原生 ESP-IDF、`menuconfig` 与 FreeRTOS 实时控制任务优先级调度。',
          tip: '真机控制将 PID 循环钉死在固定核心的 FreeRTOS Task，与 Wi-Fi/日志通信任务隔离！',
        },
      ],
      tables: [
        {
          title: 'ESP32 主力开发板选型对比',
          defaultOpen: true,
          columns: ['定位', '推荐型号', '参考价', '工程说明'],
          rows: [
            [
              '主力开发板',
              '[Adafruit ESP32-S3-DevKitC-1 (8 MB Flash)](https://www.adafruit.com/product/5312)',
              '15.95 美元',
              '双核 LX7 + 矢量指令 + 原生 USB OTG，后续跑 micro-ROS 首选',
            ],
            [
              '兼容老教程',
              '[Classic ESP32](https://www.adafruit.com/product/3269)',
              '15.00 美元',
              '外设引脚资料最丰富',
            ],
            [
              '超小体积',
              '[Seeed XIAO ESP32-C3](https://www.seeedstudio.com/Seeed-XIAO-ESP32C3-p-5431.html)',
              '4.99 美元',
              '紧凑末端传感器节点与穿戴遥操端低成本利器',
            ],
          ],
        },
      ],
    },
    {
      id: 'motor-closed-loop',
      label: '电机驱动与闭环执行器（含 L298N 避坑）',
      intro:
        '⚠️ **L298N 避坑说明**：L298N 采用老旧双极晶体管工艺，满载会产生 **2 V 以上显著压降与严重发热**。建议仅在理解 H 桥原理时用，实际小车与机器人工程务必首选 MOSFET 方案 **TB6612FNG / DRV8833**！',
      items: [
        {
          title: 'SparkFun TB6612FNG 接入指南（替代 L298N 首选）',
          url: 'https://learn.sparkfun.com/tutorials/tb6612fng-hookup-guide/all',
          secondaryUrl: {
            label: 'L298N 原理对照',
            url: 'https://dronebotworkshop.com/dc-motors-l298n-h-bridge/',
          },
          price: '教程免费 / 板卡 14.77 美元',
          recommended: true,
          summary:
            '详细讲解 MOSFET H 桥引脚定义、待机 STBY 脚与 PWM/正反转逻辑；对比 L298N 损耗差异。',
          tip: '回到本讲第 3 步，在 Robotics Bench Fig. 05 和 Fig. 06 对照 TB6612FNG 与 L298N 的压降和发热。',
        },
        {
          title: 'SimpleFOC Documentation & 步进电机驱动',
          url: 'https://docs.simplefoc.com/',
          secondaryUrl: {
            label: 'Arduino 步进教程',
            url: 'https://dronebotworkshop.com/stepper-motors-with-arduino/',
          },
          price: '免费开源',
          spec: 'FOC 磁场定向控制 · 微步细分',
          summary:
            '清晰透彻的开源无刷电机磁场定向控制（FOC）教程，实现静默力矩控制；配单/双极步进电机与 A4988 微步指南。',
        },
        {
          title: 'FeeTech STS3215 智能串行总线舵机（SO-101 核心执行器）',
          url: 'https://www.robotshop.com/products/feetech-12v-30kgcm-magnetic-encoding-servo-sts3215',
          price: '31.71 美元 / 颗',
          spec: '12 V · 30 kg·cm · 磁编码器半双工总线',
          recommended: true,
          summary:
            '支持串口级联反馈位置、速度、负载电流与温度，是贯穿 Stage 1–6 SO-101 主从机械臂的标准化关节电机。',
        },
      ],
      tables: [
        {
          title: '常用电机驱动与执行器采购对比表',
          defaultOpen: true,
          columns: ['型号', '参考价', '选型定位与说明'],
          rows: [
            [
              '[Adafruit DRV8833 双路驱动](https://www.adafruit.com/product/3297)',
              '5.95 美元',
              '最便宜的现代 MOSFET 小功率双路电机驱动',
            ],
            [
              '[SparkFun TB6612FNG 双路驱动](https://www.sparkfun.com/sparkfun-motor-driver-dual-tb6612fng-1a.html)',
              '14.77 美元',
              '替代老旧 L298N 的标准小车驱动（1.2A 连续 / 3.2A 峰值）',
            ],
            [
              '[Pololu 带编码器直流减速电机](https://www.pololu.com/product/3675)',
              '19.95 美元 / 个',
              '出厂预集成正交磁编码器，快速闭环测速与自平衡控制',
            ],
            [
              '[Pololu A4988 步进驱动](https://www.pololu.com/product/1182)',
              '8.95 美元',
              '经典微步步进驱动，配电位器限制相电流防烧电机',
            ],
            [
              '[FeeTech STS3215 总线舵机](https://www.robotshop.com/products/feetech-12v-30kgcm-magnetic-encoding-servo-sts3215)',
              '31.71 美元',
              'SO-101 核心关节舵机（主臂与从臂采用不同减速比版本）',
            ],
          ],
        },
      ],
    },
  ],

  'emb-02': [
    {
      id: 'linear-algebra-pose',
      label: '应用线性代数与空间坐标基石',
      intro:
        '重点掌握正交矩阵、三维旋转群 SO(3)、齐次刚体变换 SE(3) 与最小二乘投影，打通空间位姿变换与后续逆运动学求解。',
      items: [
        {
          title: 'Stanford ENGR108: 应用线性代数（VMLS 配套 54 讲）',
          url: 'https://www.youtube.com/playlist?list=PLoROMvodv4rMz-WbFQtNUsUElIh2cPmN9',
          secondaryUrl: {
            label: 'VMLS 免费教材',
            url: 'https://web.stanford.edu/~boyd/vmls/',
          },
          price: '免费',
          duration: '54 讲 · 约 18.5 小时',
          recommended: true,
          summary:
            'Stephen Boyd 主讲，面向工程与控制的线性代数课，跳过抽象定理证明，直奔向量、矩阵变换与最小二乘估计。',
          tip: '搭配《Vectors, Matrices, and Least Squares》免费 PDF 阅读，最小二乘章节直接对应机械臂 DLS-IK。',
        },
      ],
    },
    {
      id: 'vision-geometry',
      label: '三维视觉几何与相机标定',
      intro:
        '打牢相机标定、对极几何、点云配准（ICP）与深度学习视觉表征基础，平滑衔接手眼标定、三维感知与 VLA。',
      items: [
        {
          title: 'OpenCV Bootcamp & 棋盘格相机标定教程',
          url: 'https://courses.opencv.org/courses/course-v1:OpenCV+Bootcamp+CV0/about',
          secondaryUrl: {
            label: 'Python 标定教程',
            url: 'https://docs.opencv.org/4.x/dc/dbb/tutorial_py_calibration.html',
          },
          price: '免费',
          duration: '2–3 小时',
          summary:
            'OpenCV 官方零门槛入门营，结合棋盘格内参/外参畸变标定完整 Python 代码实操。',
          tip: '手眼标定（Eye-in-Hand / Eye-to-Hand）前务必先用棋盘格验证重投影误差 < 0.5 px。',
        },
        {
          title: 'Stanford CS231N《深度学习与计算机视觉》（精选 10 讲）',
          url: 'https://www.youtube.com/playlist?list=PLoROMvodv4rOmsNzYBMe0gJY2XS8AQg16',
          price: '免费',
          duration: '精选 10 讲（全 18 讲）· 约 11.5 小时',
          recommended: true,
          summary:
            'Fei-Fei Li、Justin Johnson 主讲（2025 春季新版），从卷积网络、Attention 到 3D 视觉与 Yunzhu Li 的 Robot Learning 专题。',
          tip: '不必看完全部 18 讲，按下方《CS231N 选看指南》聚焦机器人核心 10 讲即可。',
        },
        {
          title: '波恩大学 Cyrill Stachniss 视觉几何课程录像',
          url: 'https://www.ipb.uni-bonn.de/online-training-robotics/',
          price: '免费',
          duration: '系统课程录像',
          summary:
            '涵括移动感知、摄影测量、射影几何、光束法平差（Bundle Adjustment）与图优化 SLAM 的高口碑几何视觉资源。',
        },
        {
          title: 'Open3D Point Cloud 点云教程',
          url: 'https://www.open3d.org/docs/release/tutorial/geometry/pointcloud.html',
          price: '免费开源',
          duration: '交互文档与脚本',
          summary:
            '对 Python 开发者比 C++ PCL 友好得多的 3D 点云标准库，覆盖体素下采样、法线估计、ICP 配准与 RANSAC 平面分割。',
        },
      ],
      tables: [
        {
          title: 'CS231N 机器人方向精选 10 讲指南',
          defaultOpen: true,
          columns: ['讲次', '核心主题', '与具身方向关联'],
          rows: [
            ['第 1–6 讲', '图像分类、神经网络、反向传播与 CNN', '视觉特征提取器基石'],
            ['第 8 讲', '注意力机制（Attention）与 Transformer 架构', 'VLA / ACT 多模态注意力基础'],
            ['第 9 讲', '目标检测（Detection）与图像分割（Segmentation）', '抓取框预测与物体 Mask 切分'],
            ['第 15 讲', '三维视觉（3D Vision）', '深度、点云、NeRF/3DGS 空间表征'],
            ['第 17 讲', 'Robot Learning（哥伦比亚大学 Yunzhu Li 主讲）', '建议作为本模块压轴观看，衔接策略学习'],
          ],
        },
      ],
    },
  ],

  'emb-03': [
    {
      id: 'screw-kinematics-ik',
      label: '旋量正运动学、雅可比与逆运动学实战',
      intro:
        '掌握现代机器人学旋量理论（Screw Theory）与指数积（PoE），通过 SO-101 手推正逆运动学摆脱传统 DH 参数困惑，并实测阻尼最小二乘（DLS-IK）抗奇异点爆炸。',
      items: [
        {
          title: 'FreeRobotics · 机械臂逆运动学 Playground',
          url: 'https://freerobotics.vercel.app/playground/arm',
          price: '免费 · 网页版',
          summary:
            '拖动末端，用肘上和肘下两种构型到达同一个点。把机械臂伸直，观察雅可比行列式趋近零时，可操作性椭圆怎样退化。',
        },
        {
          title: 'Modern Robotics（西北大学 Kevin Lynch）',
          url: 'http://hades.mech.northwestern.edu/index.php/Modern_Robotics',
          secondaryUrl: {
            label: 'Coursera 专项课',
            url: 'https://www.coursera.org/specializations/modernrobotics',
          },
          price: '教材与代码库免费（Coursera 可旁听）',
          duration: '系统专项课',
          recommended: true,
          summary:
            '采用工业界主流、几何直觉更清晰的旋量理论（Screw Theory）、SO(3)/SE(3) 李群与指数积公式（PoE），提供 Python 与 MATLAB 源码。',
          tip: '重点精读 Ch 3（刚体运动）、Ch 4（PoE 正运动学）与 Ch 5（空间雅可比与静力学）。',
        },
        {
          title: 'Stanford CS223A: 机器人学导论（Oussama Khatib）',
          url: 'https://www.youtube.com/playlist?list=PL65CC0384A1798ADF',
          secondaryUrl: {
            label: '讲义/习题与考试库',
            url: 'https://see.stanford.edu/Course/CS223A',
          },
          price: '免费',
          duration: '16 讲 · 约 19 小时',
          recommended: true,
          summary:
            '经典斯坦福机器人学核心课，系统讲授空间变换、正逆运动学、雅可比矩阵、操作臂动力学与力控制。',
          tip: '建议边看边在 MuJoCo 中操控 trs_so_arm100（https://github.com/google-deepmind/mujoco_menagerie/tree/main/trs_so_arm100）印证每个关节旋量。',
        },
        {
          title: 'Peter Corke Robotics Toolbox for Python & QUT Robot Academy',
          url: 'https://github.com/petercorke/robotics-toolbox-python',
          secondaryUrl: {
            label: 'QUT 200+ 微课',
            url: 'https://robotacademy.net.au/',
          },
          price: '免费开源',
          duration: '50+ 真机模型 / 10 分钟微课',
          summary:
            'Python 版标准运动学/轨迹库，内置 Franka Panda、UR 等 50 多种模型；QUT Robot Academy 提供 200+ 节短平快概念微课。',
          tip: '用 rtbdemo 在命令行可视化机械臂关节空间轨迹与雅可比椭球。',
        },
        {
          title: '实战任务：手算 SO-101 正运动学与数值 IK 奇异点实验',
          url: 'https://github.com/TheRobotStudio/SO-ARM100',
          price: '零硬件成本可用 Python + MuJoCo',
          duration: '实验任务',
          recommended: true,
          summary:
            '写出 SO-101 5-DoF 机械臂的零位构型 M 与 5 个关节旋量轴 S_i，分别用 PoE 计算正运动学，并在伸直奇异点测试普通伪逆 vs DLS 阻尼求逆。',
          tip: '观察当关节完全伸直时最小奇异值趋近 0，普通伪逆速度爆炸而阻尼最小二乘（λ=0.05）保持平滑收敛。',
        },
      ],
    },
  ],

  'emb-04': [
    {
      id: 'urdf-xacro-task',
      label: '刚体动力学与 URDF / Xacro / MJCF 惯量排坑',
      intro:
        '围绕拉格朗日/牛顿-欧拉多体动力学、电机转子反射惯量（armature）与连杆物理张量正定性，彻底消灭仿真模型“上电炸飞”与抖动失真。',
      items: [
        {
          title: 'Official URDF Tutorial with robot_state_publisher',
          url: 'https://docs.ros.org/en/jazzy/Tutorials/Intermediate/URDF/Using-URDF-with-Robot-State-Publisher-cpp.html',
          price: '免费',
          summary:
            'ROS 2 官方 C++ 与 Python 双语标准建模教程，打通 `/joint_states` 到 `tf2` 运动学树发布。',
        },
        {
          title: 'Edouard Renard Level 2: TF, URDF, RViz, Gazebo',
          url: 'https://www.udemy.com/course/ros2-tf-urdf-rviz-gazebo/',
          price: 'Udemy 打折约 10–20 美元',
          summary:
            '专题强化 Xacro 宏复用、惯性矩阵推导、Visual/Collision 分离与 Gazebo 插件注入。',
        },
        {
          title: '实战任务：自定义 Xacro 机器人建模与惯量/碰撞体排坑',
          url: 'https://docs.ros.org/en/jazzy/Tutorials/Intermediate/URDF/Using-Xacro-to-Clean-Up-a-URDF-File.html',
          price: '本地零成本任务',
          duration: '实操实验',
          recommended: true,
          summary:
            '用 `xacro:macro` 构建四轮底盘或 5-DoF 臂：① 每个连杆惯性张量必须正定且满足 $I_{xx}+I_{yy}>I_{zz}$ ② Collision 几何使用简化 Box/Cylinder/Capsule ③ 添加合理 Joint 阻尼、转子反射惯量（armature）与 effort 限幅。',
          tip: '在 Gazebo / MuJoCo 开启 Show Inertia 与 Show Collisions，避免质心偏移或 Mesh 自碰撞炸飞！',
        },
      ],
    },
  ],

  'emb-05': [
    {
      id: 'classical-feedback-control',
      label: '经典反馈控制：串级 PID、抗积分饱和与柔顺阻抗',
      intro:
        '建立位置-速度-电流三环串级 PID、抗积分饱和（Anti-windup）、重力前馈补偿与笛卡尔阻抗柔顺控制的严谨工程直觉。',
      items: [
        {
          title: 'FreeRobotics · 无人机 PID Playground',
          url: 'https://freerobotics.vercel.app/playground/pid',
          price: '免费 · 网页版',
          summary:
            '开启阵风，对比 P、PD 与 PID 三个预设。固定其他条件，单独改变一个增益，记录超调量、调节时间和最终高度。',
        },
        {
          title: 'Brian Douglas 控制理论频道 & 免费控制电子书',
          url: 'https://www.youtube.com/@BrianBDouglas/playlists',
          secondaryUrl: {
            label: '免费电子书',
            url: 'https://engineeringmedia.com/books',
          },
          price: '免费',
          duration: '系列专栏 + 电子书',
          recommended: true,
          summary:
            '专为工程自学者打造的直觉优先控制系统课程，配《The Fundamentals of Control Theory》电子书。',
        },
        {
          title: 'MATLAB Tech Talks: Understanding PID & MPC',
          url: 'https://www.mathworks.com/videos/series/understanding-pid-control.html',
          secondaryUrl: {
            label: 'MPC 7 集专题',
            url: 'https://www.mathworks.com/videos/series/understanding-model-predictive-control.html',
          },
          price: '免费',
          duration: 'PID 7 集 + MPC 7 集',
          recommended: true,
          summary:
            'Brian Douglas 主讲，极其直观讲透 PID 抗积分饱和（Anti-windup）、微分滤波以及线性/自适应/非线性 MPC。',
        },
        {
          title: '《Feedback Systems》（Åström & Murray）权威参考',
          url: 'https://fbswiki.org/wiki/index.php/Feedback_Systems:_An_Introduction_for_Scientists_and_Engineers',
          price: '免费 PDF',
          summary: '需要查阅严谨控制数学证明与频域/状态空间细节时的案头工具书。',
        },
      ],
    },
  ],

  'emb-06': [
    {
      id: 'optimal-control-lqr-mpc',
      label: '现代最优控制：状态空间、LQR、MPC 与欠驱动机器人',
      intro:
        '从状态空间能控性出发，串联 LQR 最优调节、滚动时域模型预测控制（MPC）与全身控制（WBC），在 MuJoCo 中跑通单腿人形自平衡。',
      items: [
        {
          title: 'Steve Brunton《Control Bootcamp》',
          url: 'https://www.youtube.com/playlist?list=PLMrJAkhIeNNR20Mz-VpzgfQs5zrYi085m',
          price: '免费',
          duration: '39 集',
          recommended: true,
          summary:
            '从状态空间方程、能控性/能观性出发，串联 LQR 最优调节与卡尔曼滤波观测器的最佳入门播放列表。',
        },
        {
          title: 'MIT Underactuated Robotics（Russ Tedrake）',
          url: 'https://underactuated.csail.mit.edu/index.html',
          price: '免费教材、代码与视频',
          duration: '完整学期课程',
          recommended: true,
          summary:
            '将动态规划、LQR、Lyapunov 稳定性分析与轨迹优化落到倒立摆、双足与欠驱机器人控制上的经典著作。',
        },
        {
          title: 'Stanford AA203《Optimal and Learning-Based Control》（前 12 讲）',
          url: 'https://www.youtube.com/playlist?list=PLoROMvodv4rNsMOMF1LG3ohsTqZVJVeVp',
          secondaryUrl: {
            label: 'sp2526 课程主页',
            url: 'https://stanfordasl.github.io/aa203/sp2526/',
          },
          price: '免费',
          duration: '第 1–12 讲 · 约 15.5 小时',
          recommended: true,
          summary:
            'Marco Pavone & Daniele Gammelli 主讲，连接经典最优控制（轨迹优化、LQR、MPC）与机器人自主规划；配免费教材 [Principles of Robot Autonomy](https://porabook.com)。',
          tip: 'AA203 第 13–19 讲关于模仿与强化学习的内容已无缝衔接至 Stage 5 [12]！',
        },
        {
          title: '实战实验：DeepMind MuJoCo 单腿人形机器人 LQR 线性化平衡',
          url: 'https://colab.research.google.com/github/google-deepmind/mujoco/blob/main/python/tutorial.ipynb',
          price: '免费 · 浏览器 Colab',
          duration: '交互式实验',
          summary:
            '利用 `mj_differentiateFD` 在平衡工作点执行有限差分线性化 $(A, B)$，求解离散代数 Riccati 方程（DARE）合成 LQR 反馈矩阵实现单腿抗扰站立。',
        },
      ],
    },
  ],

  'emb-07': [
    {
      id: 'sensors-filtering',
      label: '多传感器物理原理与卡尔曼滤波融合',
      items: [
        {
          title: 'Stanford EE259: 自主传感器物理原理（精选 5 讲）',
          url: 'https://www.youtube.com/playlist?list=PLoROMvodv4rOhE007XQu707Dy52qXiZGV',
          price: '免费',
          duration: '精选 5 讲（全 21 讲）· 约 5.5 小时',
          recommended: true,
          summary:
            '从物理底层讲清 IMU 加速度计/陀螺仪为什么必然漂移，以及 LiDAR 与相机光学噪声来源（按下方精选讲次观看即可）。',
        },
        {
          title: '《Kalman and Bayesian Filters in Python》（Roger Labbe）',
          url: 'https://rlabbe.github.io/Kalman-and-Bayesian-Filters-in-Python/',
          secondaryUrl: {
            label: 'MathWorks 融合 6 集',
            url: 'https://www.mathworks.com/videos/series/understanding-sensor-fusion-and-tracking.html',
          },
          price: '免费开源',
          duration: '交互 Notebook + 6 集短片',
          recommended: true,
          summary:
            '从 g-h 滤波、离散贝叶斯一路实战 KF / EKF / UKF 与粒子滤波；搭配 MathWorks 传感器融合短片建立 IMU + 里程计直觉。',
        },
        {
          title: 'Adafruit BNO085 9-DoF 片上融合 IMU 指南',
          url: 'https://learn.adafruit.com/adafruit-9-dof-orientation-imu-fusion-breakout-bno085/overview',
          price: '免费教程 · 硬件 29.50 美元',
          spec: '片上 Cortex-M0 融合直出四元数',
          summary:
            '如果不想自己从零调 EKF 漂移，BNO085 直接通过 UART-RVC 模式高频吐出四元数与线性加速度。',
        },
        {
          title: 'Robotics Bench · MPU-6050 漂移与滤波',
          url: 'https://robotics-engineer.vercel.app/#mpu6050',
          secondaryUrl: {
            label: 'QTR-8RC 巡线实验',
            url: 'https://robotics-engineer.vercel.app/#qtr8',
          },
          price: '免费 · 网页版',
          duration: 'Fig. 09 · IMU 实验',
          summary:
            '观察陀螺仪积分为何会漂移，以及融合加速度计后倾角估计如何变化，再读本章的 EKF。QTR-8RC 实验可另用于观察巡线传感器输出。',
          tip: '做自平衡车时，可用 IMU 估计倾角并结合编码器速度。先确认编码器方向，再分别调内外环。',
        },
      ],
      tables: [
        {
          title: 'EE259 精选 5 讲观看指引',
          defaultOpen: true,
          columns: ['讲次', '主题'],
          rows: [
            ['第 5–6 讲', '加速度计与陀螺仪的物理工作原理'],
            ['第 7 讲', '惯性导航，以及为何单纯积分位置必然严重漂移'],
            ['第 15 讲', '激光雷达（LiDAR）测距与成像原理'],
            ['第 19 讲', '相机光学成像原理（衔接后续视觉感知）'],
          ],
        },
        {
          title: '主流机器人传感器选型参考',
          defaultOpen: false,
          columns: ['传感器', '参考价', '特点与选型建议'],
          rows: [
            ['HC-SR04 超声波', '3.95 美元', '成本极低，但波束宽、对织物等吸音软表面失效'],
            ['VL53L0X ToF 激光测距', '14.95 美元', '35° 窄波束无重影，适合近距防撞与高度计'],
            ['MPU-6050 6-DoF IMU', '12.95 美元', '适合手写互补/卡尔曼滤波。Robotics Bench Fig. 09 有漂移与滤波演示'],
            ['BNO085 9-DoF IMU', '29.50 美元', '片上自带融合与机器人专用 UART 模式，稳定四元数'],
            ['Pololu 磁编码器对', '8.95 美元', '给直流电机低成本加装双路测速/测位反馈'],
            ['RPLIDAR C1 360° 激光雷达', '69.00 美元（DFRobot）', '比经典 A1 更轻薄便宜，2D SLAM 默认性价比之选'],
          ],
        },
      ],
    },
    {
      id: 'slam-nav2',
      label: 'SLAM 建图、Nav2 导航与底盘三档方案',
      items: [
        {
          title: 'Nav2 Getting Started & Official Tutorials',
          url: 'https://docs.nav2.org/rolling/getting_started/index.html',
          secondaryUrl: {
            label: 'Nav2 实战教程',
            url: 'https://docs.nav2.org/rolling/tutorials/',
          },
          price: '免费',
          duration: 'Dev Container 5 分钟启动',
          recommended: true,
          summary:
            '内置 VS Code Dev Container 零配置跑通导航，覆盖 Keepout 禁行区、限速区、碰撞监测、自动回充及自定义 Behavior Tree 与规划器。',
        },
        {
          title: 'SLAM Toolbox（2D 激光）& RTAB-Map（RGB-D / 双目 3D）',
          url: 'https://github.com/SteveMacenski/slam_toolbox',
          secondaryUrl: {
            label: 'RTAB-Map ROS 2',
            url: 'https://github.com/introlab/rtabmap_ros',
          },
          price: '免费开源',
          summary:
            'SLAM Toolbox 是 ROS 2 默认支持的 2D 雷达终身建图/纯定位方案；RTAB-Map 提供支持回环检测的 3D 视觉 SLAM。',
        },
      ],
      tables: [
        {
          title: '实体 SLAM 移动底盘三档采购与零成本方案',
          defaultOpen: true,
          columns: ['预算分档', '推荐方案', '工程说明与避坑建议'],
          rows: [
            [
              '0 美元',
              'Gazebo 虚拟激光雷达跑通 SLAM Toolbox + Nav2',
              '强烈建议所有同学先零成本完成这一步，再买硬件底盘',
            ],
            [
              '250–450 美元',
              'DIY：RPLIDAR C1 (69 美元) + 树莓派 4/5 + 带编码器差速底盘 + 电池',
              '性价比与排错收获最大，亲自踩通串口 udev 与里程计融合',
            ],
            [
              '299.99–534.99 美元',
              '[Hiwonder MentorPi M1](https://www.hiwonder.com/products/mentorpi-m1) (299.99 美元起) 或 [Waveshare UGV Rover ROS 2 Kit](https://www.waveshare.com/ugv-rover-ros2-kit.htm) (534.99 美元)',
              'Waveshare 采用工业界标准的「树莓派上位机 + ESP32 实时下位机」双层架构',
            ],
          ],
        },
      ],
    },
  ],

  'emb-08': [
    {
      id: 'moveit2-manipulation',
      label: 'MoveIt 2 机械臂运动规划与操作圣经',
      intro:
        '贯通构型空间采样规划（RRT* / OMPL）、碰撞检测、力封闭抓取几何与 MoveIt Task Constructor 多阶段轨迹编排。',
      items: [
        {
          title: 'MoveIt 2 Getting Started & Task Constructor 抓取放置',
          url: 'https://moveit.picknik.ai/main/doc/tutorials/getting_started/getting_started.html',
          secondaryUrl: {
            label: 'Task Constructor',
            url: 'https://moveit.picknik.ai/main/doc/tutorials/pick_and_place_with_moveit_task_constructor/pick_and_place_with_moveit_task_constructor.html',
          },
          price: '免费',
          spec: 'Ubuntu 24.04 + ROS 2 Jazzy',
          recommended: true,
          summary:
            '官方机械臂运动学与避障规划入门，并通过 MoveIt Task Constructor 编排 Pick-and-Place 多阶段轨迹流水线。',
        },
        {
          title: 'MIT 6.4210《Robotic Manipulation》（Russ Tedrake · 12 章）',
          url: 'https://manipulation.csail.mit.edu/',
          price: '免费开源教材与课程',
          duration: '12 章系统课程',
          recommended: true,
          summary:
            '把机械臂硬件、三维点云感知、抓握力封闭、碰撞避免规划与深度学习抓取融为一体的操作必读圣经。',
        },
        {
          title: 'NVIDIA Contact-GraspNet',
          url: 'https://github.com/NVlabs/contact_graspnet',
          price: '免费开源',
          summary:
            '基于杂乱桌面深度图直接预测高质量 6-DoF 夹爪抓取位姿的标准深度学习基线模型。',
        },
      ],
    },
  ],

  'emb-09': [
    {
      id: 'ros2-core-courses',
      label: 'ROS 2 Jazzy、CycloneDDS、ros2_control 与 C++20 实时架构',
      intro:
        '⚠️ **ROS 版本选型避坑**：当前工程新项目请直接选择 **Ubuntu 24.04 + ROS 2 Jazzy + Gazebo Harmonic**，切勿再投入精力学习已正式 EOL 淘汰的 ROS 1。',
      items: [
        {
          title: 'Official ROS 2 Tutorials（Jazzy 官方文档）',
          url: 'https://docs.ros.org/en/jazzy/Tutorials.html',
          price: '免费',
          duration: 'Beginner CLI → Intermediate',
          recommended: true,
          summary:
            'ROS 2 权威官方参考。强烈建议先敲通 Beginner 命令行与话题/服务通信，再衔接 Isaac ROS 与真机硬件接口。',
        },
        {
          title: 'Articulated Robotics（Josh Newans · 全网最佳 ros2_control & TF2）',
          url: 'https://articulatedrobotics.xyz/tutorials/',
          secondaryUrl: {
            label: 'ros2_control 真机篇',
            url: 'https://articulatedrobotics.xyz/tutorials/mobile-robot/applications/ros2_control-real/',
          },
          price: '免费',
          recommended: true,
          summary:
            '从零建机器人、URDF、Gazebo、ros2_control 到部署树莓派真机跑 SLAM 导航；配专攻坐标难点的 [Coordinate Transforms](https://articulatedrobotics.xyz/category/coordinate-transforms-for-robotics) 系列。',
          tip: '搭配 [ros2_control 官方滚动文档](https://control.ros.org/rolling/index.html) 掌握仿真到真实驱动平滑切换。',
        },
        {
          title: 'MOGI-ROS 大学开源课程 & Automatic Addison',
          url: 'https://github.com/orgs/MOGI-ROS/repositories',
          secondaryUrl: {
            label: 'Automatic Addison',
            url: 'https://automaticaddison.com/tutorials/',
          },
          price: '免费开源（Apache 2.0）',
          spec: 'ROS 2 Jazzy + Gazebo Harmonic 源码',
          summary:
            'MOGI-ROS 是按周推进的完整大学课程仓库；Automatic Addison 提供同步 Jazzy 与 Lyrical 版本的食谱式速查。',
        },
        {
          title: 'The Construct 在线 ROS 2 仿真实验台',
          url: 'https://www.theconstruct.ai/',
          price: '免费层（含 3 门完整课）/ 付费 39.97 欧元/月起',
          summary:
            '直接在浏览器启动预配置好的 ROS 2 与 Gazebo/RViz 环境，免去初期安装 Ubuntu 双系统与独显折腾。',
        },
        {
          title: 'Edouard Renard: ROS 2 for Beginners Level 1',
          url: 'https://www.udemy.com/course/ros2-for-beginners/',
          price: 'Udemy 付费（打折约 10–20 美元）',
          summary:
            'C++ 与 Python 双语工程教学，结构紧凑适合习惯视频手把手带你敲节点的学习者。',
        },
        {
          title: 'NVIDIA《Getting Started With Isaac ROS》',
          url: 'https://docs.nvidia.com/learning/physical-ai/getting-started-with-isaac-ros/latest/index.html',
          price: '免费',
          duration: '2–3 小时',
          spec: 'NVIDIA GPU / Jetson 硬件加速感知',
          summary:
            '展示如何将 NITROS 零拷贝 GPU 硬件加速视觉感知与 AI 策略通过 ROS 2 管线部署到真实机器人上。',
        },
      ],
    },
  ],

  'emb-10': [
    {
      id: 'mujoco-core',
      label: 'MuJoCo 官方文档、Colab 与 Menagerie 模型库',
      items: [
        {
          title: 'Google DeepMind《MuJoCo 官方 Colab 交互式入门教程》',
          url: 'https://colab.research.google.com/github/google-deepmind/mujoco/blob/main/python/tutorial.ipynb',
          price: '免费 · 浏览器零配置',
          duration: '交互 Notebook（含 LQR 平衡示例）',
          recommended: true,
          summary:
            'DeepMind 官方出品，浏览器一键运行物理渲染、MJCF 模型热编辑、轨迹 Rollout，以及单腿人形机器人 LQR 自平衡控制实例。',
        },
        {
          title: 'MuJoCo 官方文档',
          url: 'https://mujoco.readthedocs.io/en/stable/overview.html',
          price: '免费',
          summary:
            '广义坐标求解器、软接触约束（solref/solimp）、流体阻力、肌腱/执行器与 XML 建模规范的权威手册。',
        },
        {
          title: 'mujoco_menagerie 真机模型库（含 trs_so_arm100 虚拟 SO-101）',
          url: 'https://github.com/google-deepmind/mujoco_menagerie',
          secondaryUrl: {
            label: 'SO-101 虚拟模型',
            url: 'https://github.com/google-deepmind/mujoco_menagerie/tree/main/trs_so_arm100',
          },
          price: '免费开源',
          spec: '6-DoF SO-101 虚拟控制 + 末端位姿读取',
          recommended: true,
          summary:
            '谷歌 DeepMind 官方高精度校准真机资产库；借助 trs_so_arm100，在花钱买实臂前就能用 Python 闭环控制 SO-101 全部关节。',
        },
        {
          title: 'Gymnasium MuJoCo 强化学习标准环境',
          url: 'https://gymnasium.farama.org/environments/mujoco/',
          price: '免费开源',
          summary:
            'HalfCheetah、Hopper、Walker2d、Ant、Humanoid 等经典连续控制算法基准标准 API。',
        },
      ],
    },
    {
      id: 'gazebo-harmonic-task',
      label: 'Gazebo Harmonic 与传感器插件仿真',
      items: [
        {
          title: 'Gazebo Harmonic 官方入门文档',
          url: 'https://gazebosim.org/docs/latest/getstarted/',
          price: '免费',
          spec: 'ROS 2 Jazzy 原生配套版本',
          recommended: true,
          summary:
            '与 ROS 2 Jazzy 官方配对的现代 Gazebo Harmonic 文档，涵盖 SDF 世界构建、`ros_gz_bridge` 桥接与物理引擎切换。',
        },
        {
          title: '实战任务：Gazebo 传感器插件配置 & trs_so_arm100 关节闭环',
          url: 'https://gazebosim.org/docs/latest/sensors/',
          secondaryUrl: {
            label: 'trs_so_arm100 XML',
            url: 'https://github.com/google-deepmind/mujoco_menagerie/tree/main/trs_so_arm100',
          },
          price: '零硬件成本',
          duration: '双手仿真实验',
          summary:
            '① 在 Gazebo Harmonic 中为移动机器人挂载 IMU、2D/3D LiDAR 与 RGB-D 深度相机插件并在 RViz2 验证噪声模型；② 在 MuJoCo 加载 `trs_so_arm100` 完成关节位置伺服与夹爪接触力监测。',
          tip: '注意区分 MuJoCo 四元数 `wxyz` 排列与 ROS 2 / Gazebo `xyzw` 排列！',
        },
      ],
    },
  ],

  'emb-11': [
    {
      id: 'isaac-sim-hw',
      label: 'Isaac Sim 入门、Brev 云方案与硬件限制',
      intro:
        '⚠️ **关键显卡硬件红线**：Isaac Sim 依赖实时光线追踪视口，**本地最低需 RTX 4080（16 GB VRAM）**；**明确不支持无 RT 核心的数据中心加速卡 A100 / H100**（A100/H100 可用于无头训练或大模型微调，但无法本地运行 Isaac Sim 图形与 RTX 传感器渲染）。没有 RTX 独显可使用官方预装云主机 **Brev**。',
      items: [
        {
          title: 'NVIDIA《Getting Started With Isaac Sim》（含 Brev 云 GPU 入口）',
          url: 'https://docs.nvidia.com/learning/physical-ai/getting-started-with-isaac-sim/latest/index.html',
          price: '免费',
          duration: '2–3 小时',
          spec: '本地 RTX 4080 16GB+ / 或直接用课程页面 Brev 云 GPU',
          recommended: true,
          summary:
            '零基础从 USD 场景构建、URDF 导入、关节物理属性设定、深度相机添加一路跑通首次物理仿真。',
          tip: '没有 16 GB+ RTX 显卡千万别硬扛本地安装，直接点课程页内 Brev 预装环境启动！',
        },
        {
          title: 'Isaac Sim 官方硬件与显卡要求说明',
          url: 'https://docs.isaacsim.omniverse.nvidia.com/6.0.0/installation/requirements.html',
          price: '官方文档',
          spec: '最低 RTX 4080 16GB · 禁止无 RT 核心的 A100 / H100',
          summary:
            '详尽列出驱动版本、显存下限、Ubuntu 版本矩阵，以及为何 RTX 光追核心（RT Cores）对激光雷达/相机仿真不可或缺。',
        },
      ],
    },
    {
      id: 'isaac-lab-distill',
      label: 'Isaac Lab 并发训练与 SO-101 师生蒸馏',
      items: [
        {
          title: 'NVIDIA《Getting Started With Isaac Lab》（SO-101 装瓶师生蒸馏）',
          url: 'https://docs.nvidia.com/learning/physical-ai/getting-started-with-isaac-lab/latest/index.html',
          price: '免费',
          duration: '4–7 小时',
          spec: 'GPU 万级并发 · Teacher-Student 策略蒸馏',
          recommended: true,
          summary:
            '硬核实战：在并发环境中训练 SO-101 机械臂将样品管精准插入试管架（装瓶任务）——先训练能读全状态真值的特权 Teacher 策略，再蒸馏给只依赖相机图像的学生策略 Student。',
          tip: 'Teacher-Student 非对称信息蒸馏也是四足/人形机器人盲走 Sim-to-Real 的业界通用范式。',
        },
        {
          title: 'Isaac Lab 官方 GitHub 开源仓库',
          url: 'https://github.com/isaac-sim/IsaacLab',
          price: '免费开源（BSD-3）',
          summary:
            'NVIDIA 最新一代 GPU 并行强化学习、模仿学习与遥操作统一框架，完全接替已停止更新的旧版 Isaac Gym。',
        },
      ],
    },
  ],

  'emb-12': [
    {
      id: 'rl-courses',
      label: '强化学习公开课与选读',
      items: [
        {
          title: '🌟 Hugging Face《Deep RL Course》+ Stable-Baselines3 文档',
          url: 'https://huggingface.co/learn/deep-rl-course/unit0/introduction',
          secondaryUrl: {
            label: 'SB3 官方文档',
            url: 'https://stable-baselines3.readthedocs.io/',
          },
          price: '免费开源',
          duration: '重点 Unit 1–4, Unit 6, Unit 8',
          recommended: true,
          summary:
            '最快上手实战路径：刷完 Unit 1–4 价值/策略基础、Unit 6（机器人 Actor-Critic）与 Unit 8（手写并调通 PPO），配合 SB3 在 Gymnasium MuJoCo 环境验证 PPO/SAC。',
        },
        {
          title: '🌟 Stanford AA203《Optimal and Learning-Based Control》（第 13–19 讲）',
          url: 'https://www.youtube.com/playlist?list=PLoROMvodv4rNsMOMF1LG3ohsTqZVJVeVp',
          secondaryUrl: {
            label: 'sp2526 主页',
            url: 'https://stanfordasl.github.io/aa203/sp2526/',
          },
          price: '免费',
          duration: '7 讲（第 13–19 讲）· 约 9.5 小时',
          recommended: true,
          summary:
            '完美衔接 Stage 2 最优控制，一路推导到模仿学习、Q-learning、Policy Optimization 与基于模型的端到端控制。',
        },
        {
          title: '🌟 Stanford CS224R《深度强化学习》（Chelsea Finn · 精选 7 讲）',
          url: 'https://www.youtube.com/playlist?list=PLoROMvodv4rPwxE0ONYRa_itZFdaKCylL',
          secondaryUrl: {
            label: '课程主页',
            url: 'https://cs224r.stanford.edu/',
          },
          price: '免费',
          duration: '2025 春季新版 · 精选 7 讲约 7.5 小时',
          recommended: true,
          summary:
            '最具代表性的现代机器人 RL 课程！先看第 1 讲总览，再精看 Offline RL、Actor-Critic、Model-based RL 等关键 7 讲。',
        },
        {
          title: 'Stanford CS234（Emma Brunskill）& UC Berkeley CS 285（Sergey Levine）',
          url: 'https://www.youtube.com/playlist?list=PLoROMvodv4rN4wG6Nk6sNpTEbuOSosZdX',
          secondaryUrl: {
            label: 'Berkeley CS 285',
            url: 'https://rail.eecs.berkeley.edu/deeprlcourse',
          },
          price: '免费',
          summary:
            '如果觉得 CS224R 步调偏快，CS234 提供更循序渐进的数学推导；CS 285 则是深度 RL 理论深度的最高标准参考。',
        },
        {
          title: 'Glen Berseth《Robot Learning》· Lec 06 策略梯度',
          url: 'https://robotlearningbook.com/lectures/lec06/',
          price: '免费 · 课程选读',
          summary:
            '在读本讲 PPO 之前，先用 Lec 06 的课件和视频复习如何从轨迹回报估计策略梯度。',
        },
      ],
      tables: [
        {
          title: 'AA203 第 13–19 讲学习导览表',
          defaultOpen: false,
          columns: ['讲次', '主题'],
          rows: [
            ['第 13 讲', '学习控制导论'],
            ['第 14–15 讲', '模仿学习与强化学习导论'],
            ['第 16 讲', '强化学习基础（MDP / Bellmann 方程）'],
            ['第 17 讲', 'Q-learning 等基于价值的方法'],
            ['第 18 讲', '策略优化（Policy Optimization）'],
            ['第 19 讲', '基于模型的强化学习与感知到电机的端到端流程'],
          ],
        },
        {
          title: 'CS224R 机器人 RL 精选 7 讲导览表',
          defaultOpen: true,
          columns: ['讲次', '核心主题与工程意义'],
          rows: [
            ['第 2 讲', '模仿学习（Imitation Learning）'],
            ['第 3 讲', '策略梯度（Policy Gradients）'],
            ['第 4 讲', 'Actor-Critic 方法（GAE 优势估计）'],
            ['第 6 讲', 'Q-learning 与离策略采样'],
            ['第 7 讲', '离线强化学习（Offline RL）：用固定真机数据集学习免盲目试错'],
            ['第 11 讲', '基于模型的强化学习（Model-based RL）'],
            ['第 16 讲', '机器人强化学习与真实世界自主性面临的挑战'],
          ],
        },
      ],
    },
    {
      id: 'locomotion-frameworks',
      label: '足式/人形开源框架与改奖实战',
      items: [
        {
          title: '🌟 宇树官方开源 unitree_rl_gym（Go2 / H1 / H1_2 / G1）',
          url: 'https://github.com/unitreerobotics/unitree_rl_gym',
          price: '免费开源',
          spec: '支持 Go2 四足 + H1/H1_2/G1 人形',
          recommended: true,
          summary:
            '宇树官方运控训练源码库，清晰呈现全行业标准四步落地工作流：train → play → sim2sim（Isaac 到 MuJoCo 交叉验证）→ sim2real。',
        },
        {
          title: '🌟 Google DeepMind MuJoCo Playground（4 个免费 Colab）',
          url: 'https://github.com/google-deepmind/mujoco_playground',
          price: '免费开源（Apache 2.0）',
          duration: '4 个免费 Colab 即开即跑',
          recommended: true,
          summary:
            '基于 MJX 的零配置浏览器 Colab 加速 RL 仓库，数分钟内直接在云端免费 GPU 上训出四足行走与灵巧抓握策略。',
        },
        {
          title: '实战任务：四足步态奖励函数修改与 Sim-to-Sim 验证实验',
          url: 'https://github.com/google-deepmind/mujoco_playground',
          price: '免费 Colab / 本地运行',
          duration: '步态调参实验',
          summary:
            '在 MuJoCo Playground 或 unitree_rl_gym 中调整足端抬腿高度惩罚（feet_air_time）、躯干姿态稳定权重与电机力矩平滑项（dof_acc / action_rate），对比小跑步态与 Sim2Sim 跨越乱石地形的稳定性变化。',
          tip: '切忌在训练初期给过大动作惩罚，否则策略会学会“原地僵硬站着不动”来逃避扣分！',
        },
      ],
    },
  ],

  'emb-13': [
    {
      id: 'sim2real-capstone',
      label: 'Sim-to-Real 毕业大课与四大技术',
      intro:
        '跨越虚拟仿真的“最后半米”：在真机首次通电或吊装前，必须同时攻克参数随机化、真实协同微调、Cosmos 数据生成与电机真实响应差测量。',
      items: [
        {
          title: '🌟 NVIDIA 毕业大课《Train an SO-101 Robot From Sim-to-Real With NVIDIA Isaac》',
          url: 'https://docs.nvidia.com/learning/physical-ai/sim-to-real-so-101/latest/index.html',
          price: '免费',
          duration: '6–10 小时（本路线压轴大课）',
          spec: 'GR00T 策略 + 真实 SO-101 机械臂抓取离心管',
          recommended: true,
          summary:
            '完整实战闭环：在 Isaac Lab 训练 GR00T 策略抓起离心管并精准放回支架，最终零样本 / 微调部署到桌面的真实 SO-101 机械臂上。',
          tip: '重点精学下表总结的消除虚实差距四大技术（尤其是 SAGE 与 GapONet 测量电机延迟差距）。',
        },
        {
          title: 'Glen Berseth《Robot Learning》· Lec 18 Sim-to-Real Transfer',
          url: 'https://robotlearningbook.com/lectures/lec18/',
          price: '免费 · 课程选读',
          summary:
            '结合课件和视频，选一个虚实差距写出它如何影响策略行为，以及用哪项对照实验可以测出差距。',
        },
      ],
      tables: [
        {
          title: '弥合 Sim-to-Real 虚实差距四大核心技术',
          defaultOpen: true,
          columns: ['序号', '核心技术', '解决的物理痛点'],
          rows: [
            ['1', '域随机化（Domain Randomization）', '随机化连杆质量、摩擦系数、传感器延迟与环境光照纹理，防止策略对单一点仿真参数过拟合'],
            ['2', '真机与仿真联合训练（Co-training with Real Data）', '混入少量真实物理采集轨迹，把视觉域偏置与接触边界拉回真实分布'],
            ['3', 'NVIDIA Cosmos 世界模型数据增强', '利用生成式世界模型把单调仿真背景扩展成多样性真机光照/材质场景'],
            ['4', 'SAGE 与 GapONet 电机差距测量补偿', '专门量化仿真理想电机模型与真实舵机（如 STS3215）齿轮回差、死区及带宽滞后（Motor Gap）并闭环补偿'],
          ],
        },
      ],
    },
    {
      id: 'humanoid-industrial',
      label: '人形全身遥操与工业平台扩展',
      items: [
        {
          title: 'NVIDIA GR00T + Unitree G1 端到端人形研发部署课',
          url: 'https://docs.nvidia.com/learning/physical-ai',
          price: '免费',
          duration: '4–12 小时',
          spec: 'Unitree G1 + Isaac GR00T + Jetson Thor',
          recommended: true,
          summary:
            '完整演示如何对宇树 G1 人形机器人执行全身遥操作与演示录制、微调 GR00T 基座策略并最终部署到机载 Jetson Thor 计算盒。',
          tip: '在 NVIDIA Physical AI 目录页进入《How to Develop and Deploy Humanoid Robots End-to-End With NVIDIA Isaac GR00T and Unitree G1》。',
        },
        {
          title: 'Boston Dynamics Spot SDK 官方工业文档',
          url: 'https://dev.bostondynamics.com',
          price: '免费开放',
          summary:
            '全面公开四足狗 Spot 的底层状态服务、机械臂协调控制与工厂自主巡检导航 gRPC API，看懂工业级安全性与状态机规范。',
        },
        {
          title: 'Universal Robots Academy 优傲协作臂官方互动课',
          url: 'https://academy.universal-robots.com',
          price: '免费在线互动课',
          summary:
            '工业协作机械臂与新一代 PolyScope X 控制系统的标准实战培训入口，适合对接制造业现场集成项目。',
        },
      ],
    },
  ],

  'emb-14': [
    {
      id: 'lerobot-curriculum',
      label: 'LeRobot 开源生态与模仿学习课程',
      intro:
        '深入剖析行为克隆（BC）复合误差瓶颈，吃透 ACT 动作分块（Action Chunking + Temporal Ensembling）与 Diffusion Policy 多模态轨迹生成源码。',
      items: [
        {
          title: '🌟 Hugging Face Robotics Course（`robotics-course`）',
          url: 'https://huggingface.co/learn/robotics-course',
          price: '免费',
          duration: '每单元约 30–45 分钟',
          recommended: true,
          summary:
            '零硬件依赖起步！从经典机器人学顺滑过渡到行为克隆、动作分块（ACT）、Diffusion Policy 与现代 LeRobot 工具链。',
        },
        {
          title: 'LeRobot 团队《Robot Learning: A Tutorial》',
          url: 'https://huggingface.co/spaces/lerobot/robot-learning-tutorial',
          price: '免费交互教材',
          summary:
            'Hugging Face 机器人课程所依托的长篇交互式深度教程，建议与 `robotics-course` 按章节对照精读。',
        },
        {
          title: 'LeRobot 官方文档 & GitHub 核心源码仓库',
          url: 'https://huggingface.co/docs/lerobot/index',
          secondaryUrl: {
            label: 'GitHub 源码',
            url: 'https://github.com/huggingface/lerobot',
          },
          price: '免费开源（Apache 2.0）',
          spec: 'ACT · Diffusion Policy · VQ-BeT · TD-MPC',
          recommended: true,
          summary:
            '深入阅读 ACT 时序集成（Temporal Ensembling）与 Diffusion Policy 1D U-Net / DDIM 条件采样的工业标准源码实现。',
        },
      ],
    },
  ],

  'emb-15': [
    {
      id: 'vla-models-and-roadmap',
      label: '机器人学习前沿讲座与 VLA 基座模型',
      intro:
        '⚠️ **显存与数据量硬约束一览**：`SmolVLA`（4.5 亿参数）至少需录制 **50 条轨迹起步（25 条不足以收敛）**；`openpi`（π₀）推理 `> 8 GB`、LoRA 微调 `> 22.5 GB` 需 **RTX 4090**、全量微调需 **A100 / H100**；`Isaac-GR00T N1.7` 推理需 `≥ 16 GB` 显存。',
      items: [
        {
          title: 'FreeRobotics · M6 机器人学习前沿讲座',
          url: 'https://freerobotics.vercel.app/roadmap/month-6',
          price: '免费 · 网页版',
          duration: 'M6 讲座选读',
          recommended: true,
          summary:
            '从 M6 选一场机器人学习讲座，记录所讲方法的观测输入、动作输出与训练数据，再与本讲的 VLA 模型对照。',
        },
        {
          title: 'Physical Intelligence openpi（π₀ / π₀-FAST / π₀.₅）',
          url: 'https://github.com/Physical-Intelligence/openpi',
          price: '开源权重 · Apache 2.0',
          spec: '推理 >8 GB · LoRA >22.5 GB (RTX 4090) · 全量需 A100/H100',
          recommended: true,
          summary:
            '在 10,000+ 小时跨本体真机数据上预训练的流匹配与 FAST 离散动作基座模型官方仓库，含 JAX / PyTorch 双实现。',
        },
        {
          title: '🌟 Hugging Face SmolVLA（4.5 亿参数轻量 VLA 首选）',
          url: 'https://huggingface.co/docs/lerobot/smolvla',
          secondaryUrl: {
            label: 'SmolVLA 权重',
            url: 'https://huggingface.co/lerobot/smolvla_base',
          },
          price: '开源免费（450M）',
          spec: '消费级低显存友好 · 至少需 50 条轨迹（25 条不够）',
          recommended: true,
          summary:
            '专为没有数据中心显卡的自学者设计：在 SO-101 实测微调效果优异，官方明确提示至少采足 50 条高质量演示以避开欠拟合。',
        },
        {
          title: 'OpenVLA（7B 全开源跨本体 VLA 标杆）',
          url: 'https://openvla.github.io/',
          price: '完全开源（7B 参数）',
          spec: '需大显存 GPU 集群 / LoRA 适配',
          summary:
            '基于 Open X-Embodiment 97 万条真机轨迹预训练，代码库与 256-bin 词元化文档清晰完整，最适合精读 VLA 源码机制。',
        },
        {
          title: 'NVIDIA Isaac-GR00T N1.7 & Google Gemini Robotics ER 2',
          url: 'https://github.com/Nvidia/Isaac-GR00T',
          secondaryUrl: {
            label: 'Gemini Robotics ER 2',
            url: 'https://aistudio.google.com/docs/robotics-overview',
          },
          price: 'GR00T 开源许可 / Gemini 云端免费预览',
          spec: 'GR00T 推理 ≥16 GB 显存 · Gemini 云端 API 空间规划',
          summary:
            'GR00T N1.7 是与 π₀ 架构相通的通用人形动作基座；Gemini Robotics ER 2 位于高层负责三维空间推理、视觉指向定位（Pointing）与多任务编排。',
        },
      ],
      tables: [
        {
          title: '五大 VLA / 高层规划基座模型硬指标对比表',
          defaultOpen: true,
          columns: ['模型 / 仓库', '参数与许可', '显存/数据硬门槛', '适用场景与实战要点'],
          rows: [
            ['[openpi (π₀/FAST/π₀.₅)](https://github.com/Physical-Intelligence/openpi)', 'Apache 2.0 开源权重', '推理 >8 GB；LoRA >22.5 GB (RTX 4090)；全量需 A100/H100', '10,000+ 小时真机预训练；留意 τ=1→0 反向流匹配积分'],
            ['[SmolVLA](https://huggingface.co/docs/lerobot/smolvla)', '450M · 开源', '消费级低显存可用；SO-101 实测需 ≥50 条轨迹（25 条不够）', '无高配算力学习者低成本真机微调首选'],
            ['[OpenVLA](https://openvla.github.io/)', '7B · 完全开源', '显存占用较大（7B 自回归）', '97 万轨迹预训练，源码清晰适合论文拆解与 LoRA 实验'],
            ['[Isaac-GR00T N1.7](https://github.com/Nvidia/Isaac-GR00T)', '代码 Apache 2.0 / NVIDIA 模型许可', '推理 ≥16 GB 显存', '通用人形机器人基座，架构与 π₀ Flow Matching 高度相通'],
            ['[Gemini Robotics ER 2](https://aistudio.google.com/docs/robotics-overview)', 'Google AI Studio 免费预览', '云端 API（免本地大显存）', '作为高层 Planner 进行任务拆解、3D 空间理解与视觉 Pointing'],
          ],
        },
      ],
    },
    {
      id: 'stanford-seminars',
      label: 'Stanford Seminar 九大前沿必看讲座',
      intro:
        '动手做毕业作品前，按顺序精看以下 9 场斯坦福 / CMU / 清华 / NVIDIA 一线学者前沿讲座（更多历年归档见 [Stanford Robotics Seminar Archive](https://stanfordasl.github.io/robotics_seminar/)）。',
      items: [
        {
          title: '1. Yunzhu Li — Robot Learning（CS231N 第 17 讲）',
          url: 'https://www.youtube.com/watch?v=XSfmOH_xVSU',
          price: '免费',
          summary: '哥伦比亚大学助理教授系统梳理三维视觉物理表征与可变形物体机器人学习结合点。',
        },
        {
          title: '2. Ashish Kumar — Advancing Robot Intelligence（CS224R 第 17 讲）',
          url: 'https://www.youtube.com/watch?v=Hp1WBWghrak',
          price: '免费',
          summary: '深入拆解强化学习如何在真实世界驱动高敏捷性、高灵巧度四足与人形突破。',
        },
        {
          title: '3. Chelsea Finn — Frontiers in Robot Learning（CS224R 第 18 讲）',
          url: 'https://www.youtube.com/watch?v=FacJ_1tTSx4',
          price: '免费',
          summary: 'Stanford / Physical Intelligence 联合创始人纵览通用具身基座策略核心难点与下一代方向。',
        },
        {
          title: '4. Max Simchowitz — Gen Control, Action Chunking & Moravec 悖论',
          url: 'https://www.youtube.com/watch?v=D7e7oUbtkFM',
          price: '免费',
          summary: '从理论根源解释为何人类下意识动作极难复现，以及动作分块（Action Chunking）何以成为收敛关键。',
        },
        {
          title: '5. Yue Wang — Ψ₀: 人形全身移动与操作开源基座模型',
          url: 'https://www.youtube.com/watch?v=popjDuA-whA',
          price: '免费',
          summary: '南加州大学展示 Ψ₀ 如何实现人形机器人上肢操作与下肢移动协同控制的统一基座架构。',
        },
        {
          title: '6. 清华大学高阳 — Manipulation Data Pyramid（操作数据金字塔）',
          url: 'https://www.youtube.com/watch?v=99wIpauDEmY',
          price: '免费',
          summary: '系统剖析互联网人类视频、低成本遥操作与高价值真机交互三层数据的规模配比哲学。',
        },
        {
          title: '7. Jonas Frey — Embodied Foundation Models',
          url: 'https://www.youtube.com/watch?v=5uWtpDON7Vs',
          price: '免费',
          summary: '苏黎世/斯坦福团队分享足式穿行复杂地形与灵活操作的具身基座建模和 Sim-to-Real 经验。',
        },
        {
          title: '8. Danfei Xu — Robot Learning from Human Experience',
          url: 'https://www.youtube.com/watch?v=NUtaN10cVDc',
          price: '免费',
          summary: '佐治亚理工 / NVIDIA 阐释机器人如何跨越本体差异高效吸收第一视角人类操作示范。',
        },
        {
          title: '9. Chelsea Finn & 吴恩达（Andrew Ng）— AI and Robotics 对谈',
          url: 'https://www.youtube.com/watch?v=IT734HriiHQ',
          price: '免费',
          duration: '33 分钟深度对话',
          summary: '探讨具身智能落地拐点，并在对话收尾给出个人从零切入机器人与强化学习的坦诚建议。',
        },
      ],
    },
  ],

  'emb-16': [
    {
      id: 'cycloid-so101',
      label: 'SO-101 开源双臂 BOM 组装（$229.88）与摆线减速器',
      items: [
        {
          title: '🌟 SO-101（SO-ARM100）官方开源主从机械臂仓库',
          url: 'https://github.com/TheRobotStudio/SO-ARM100',
          price: '主从双臂 BOM 229.88 美元 / 单从臂 121.94 美元（不含打印件）',
          spec: '5-DoF + 夹爪 · STS3215 异构减速比配对',
          recommended: true,
          summary:
            '贯穿本课程核心开源硬件：从臂用 6 颗大减速比 STS3215 保证输出力矩；主臂配较低减速比同系舵机兼顾自重支撑与手握顺滑反驱遥操作。',
          tip: '实战任务：**TPU 柔性夹爪指垫设计与 SO-101 主从装配标定**（主臂零位与从臂关节方向一致性校验）。',
        },
        {
          title: 'OpenCycloid: 3D 打印开源摆线减速器回差实验',
          url: 'https://www.instructables.com/OpenCycloid-3D-printed-Open-Source-Robotic-Actuato/',
          price: '免费开源教程',
          duration: '设计打印 + 回差测量实验',
          summary:
            '亲手设计并打印摆线减速器（Cycloidal Drive），用百分表/倾角仪实测并迭代优化空程回差（Backlash）。',
        },
        {
          title: 'OpenBot · 智能手机驱动的低成本（~$50）开源轮式机器人栈',
          url: 'https://github.com/ob-f/OpenBot',
          secondaryUrl: {
            label: 'OpenBot 官网',
            url: 'https://www.openbot.org',
          },
          price: '开源软件 + 约 50 美元小车底盘 BOM',
          summary:
            'Intel ISL 开源的移动机器人硬件与移动端软件栈，利用现成智能手机提供视觉与算力，可运行实时人体跟随与自主导航，适合作为 SO-101 机械臂之外的低成本移动底盘拓展。',
        },
      ],
      tables: [
        {
          title: 'SO-101 官方授权套件采购渠道与四档替代方案',
          defaultOpen: true,
          columns: ['类型/预算', '产品或方案', '参考价', '工程配置与取舍'],
          rows: [
            ['成品套件', '[Seeed Studio SO-ARM101 Pro](https://www.seeedstudio.com/SO-ARM101-Low-Cost-AI-Arm-Kit-Pro-p-6427.html) + [官方打印件](https://www.seeedstudio.com/SO-ARM101-3D-printed-Enclosure-p-6428.html)', '277.99 + 30.99 美元', '舵机/主控完整套装 + 原厂校准打印件'],
            ['成品套件', '[Robonine SO-ARM101 Kit](https://robonine.com/shop/so-arm101-black-robotic-arm-kit/)', '349.00 美元', '北美现货完整黑色套件'],
            ['成品套件', '[WowRobo SO-ARM101 Kit](https://openelab.com/products/wowrobo-robotics-so-arm101-diykit)', '325.99 美元起', '完整 DIY 硬件套装'],
            ['替代：0 美元', 'MuJoCo [`trs_so_arm100`](https://github.com/google-deepmind/mujoco_menagerie/tree/main/trs_so_arm100) 模型', '0 美元', '纯仿真验证运动学、RL 与 LeRobot 策略'],
            ['替代：50–80 美元', '[EEZYbotARM MK2](https://www.thingiverse.com/thing:1454048) + MG996R 舵机', '50–80 美元', '纯连杆运动学启蒙'],
            ['替代：约 122 美元', '只攒一台 SO-101 从臂', '约 121.94 美元', '省去主臂，保留全套 LeRobot 策略部署软件栈'],
            ['替代：199.99 美元', '[Hiwonder xArm 1S](https://www.hiwonder.com/products/xarm-1s)', '199.99 美元', '开箱即用串口舵机臂，软件生态与 SO-101 独立'],
          ],
        },
      ],
    },
    {
      id: 'cad-dfm',
      label: '四大 CAD 选型与 DFM 指南',
      intro:
        '💡 **CAD 学习原则**：下面四款软件只需选定一款深入精进（机器人推荐首选 Onshape 或 FreeCAD），切勿在工具之间频繁切换！',
      items: [
        {
          title: 'Protolabs Network: Design for 3D Printing（DFM 指南）',
          url: 'https://www.hubs.com/knowledge-base/design-for-3d-printing/',
          price: '免费',
          recommended: true,
          summary:
            '打印结构件前必读：壁厚下限、悬垂角度、层间剪力方向、轴承配合间隙与卡扣（Snap-fit）设计规范。',
        },
        {
          title: 'Onshape Learning Center（浏览器 CAD + 官方认证）',
          url: 'https://learn.onshape.com/learning-paths/onshape-fundamentals-cad',
          price: '免费（文档公开）',
          summary:
            '直接浏览器运行免配置，自带 Mate 装配体与机器人竞赛路径，适合衔接 `onshape-to-robot`。',
        },
        {
          title: 'Product Design Online: 30 天学会 Autodesk Fusion',
          url: 'https://productdesignonline.com/learn-autodesk-fusion-360-in-30-days-official-course/',
          price: '免费课程 · 个人版免费（每 3 年续期）',
          duration: '30 课 · 30 个建模零件',
          summary:
            '通过 30 天每天一个零件，快速建立参数化草图约束与工业建模肌肉记忆。',
        },
        {
          title: 'MangoJelly Solutions FreeCAD 系列教程',
          url: 'https://www.youtube.com/@MangoJellySolutions',
          price: '开源免费本地运行',
          summary:
            '面向创客与机器人的模块化 FreeCAD 教程，2026 年 FreeCAD 1.1 版本稳定性显著提升。',
        },
      ],
      tables: [
        {
          title: '四大 CAD 建模软件费用、优势与限制对照',
          defaultOpen: true,
          columns: ['软件', '费用', '优势', '限制与注意事项'],
          rows: [
            ['Onshape Free', '免费', '浏览器运行，Mate 关节装配配合极契合机械臂/URDF', '免费版所有模型文档公开'],
            ['Autodesk Fusion 个人版', '免费（非商用/低于 1,000 美元年收）', '参数化+CAM/3D 打印工作流平滑，每 3 年续期', '导入导出通用工程格式受限'],
            ['FreeCAD (1.1+)', '开源免费', '本地运行、零云端限制、永无封号或涨价风险', '界面交互需短期适应'],
            ['SOLIDWORKS for Makers', '48 美元/年', '传统机械工业界最普及标准工具', '创客版带水印，不能直接在商业版打开'],
          ],
        },
      ],
    },
    {
      id: '3d-printing-materials',
      label: '3D 打印校准、耗材（PLA+/PETG/TPU）与机型推荐',
      items: [
        {
          title: 'OrcaSlicer Calibration Wiki & Teaching Tech 校准网站',
          url: 'https://github.com/OrcaSlicer/OrcaSlicer/wiki/Calibration',
          secondaryUrl: {
            label: 'Teaching Tech 向导',
            url: 'https://teachingtechyt.github.io/calibration.html',
          },
          price: '免费',
          recommended: true,
          summary:
            '按标准工程顺序调通温度、流量、压力提前（Pressure Advance）、回抽与尺寸收缩补偿，确保舵机盘配合严丝合缝。',
        },
        {
          title: 'CNC Kitchen 实测频道 & 公差测试规 STL',
          url: 'https://www.youtube.com/@CNCKitchen',
          secondaryUrl: {
            label: '公差规 STL 下载',
            url: 'https://www.printables.com/model/57067-clearance-and-tolerance-3d-printer-gauge',
          },
          price: '免费',
          summary:
            '用拉力计实测壁厚（Wall Loops）、热熔螺母（Heat-set insert）与打印方向对机械臂抗弯强度的影响；先打公差规再打大件！',
          tip: '耗材选型：**PLA+** 高刚度易打印作机械臂连杆主力；**PETG** 耐温抗蠕变作电机支架；**TPU** 弹性高摩擦作柔性夹爪指垫。',
        },
      ],
      tables: [
        {
          title: '推荐 3D 打印机型对比表',
          defaultOpen: false,
          columns: ['定位', '推荐机型', '参考价', '特点与适配耗材'],
          rows: [
            ['入门性价比', '[Creality Ender-3 V3 SE](https://store.creality.com/products/ender-3-v3-se-3d-printer)', '199 美元', '最低预算可靠打 PLA+/PETG/TPU 起点'],
            ['入门性价比', '[Bambu Lab A1 mini](https://www.bestbuy.com/product/bambu-lab-a1-mini-3d-printer-silver/CZTZV9ZGGV)', '219.99 美元', '小尺寸免调平上手极快'],
            ['主力推荐', '[Bambu Lab A1](https://www.bestbuy.com/product/bambu-lab-a1-3d-printer-silver/CZW2ZH33H4)', '299.99 美元', '256 mm 大热床，一次打完 SO-101 整臂外壳'],
            ['工程进阶', '[Creality K1C](https://store.creality.com/products/k1c-3d-printer)', '369 美元', '配硬化钢喷嘴，直接打印碳纤增强 PA-CF/PETG-CF'],
            ['工程进阶', '[Bambu Lab P1S](https://us.store.bambulab.com/products/p1s)', '799 美元', '全封箱 CoreXY，稳定打印 ABS/ASA 耐热结构件'],
          ],
        },
      ],
    },
    {
      id: 'so101-il-lab',
      label: 'SO-101 50+50 采数对比实验与五项毕业硬核产出',
      items: [
        {
          title: '🌟 LeRobot SO-101 组装与主从标定官方指南（so101）',
          url: 'https://huggingface.co/docs/lerobot/so101',
          price: '免费',
          recommended: true,
          summary:
            '手把手定位 `/dev/ttyACM*` 总线端口、写入电机 ID、执行主从双臂零位与正负方向标定，验证主臂带从臂零延迟跟随。',
        },
        {
          title: '🌟《Imitation Learning on Real-World Robots》真机实战指南（il_robots）',
          url: 'https://huggingface.co/docs/lerobot/il_robots',
          price: '免费',
          duration: '录制 50+50 演示 & 真机部署实验',
          recommended: true,
          summary:
            '涵盖连接腕部/顶视双目相机、手握主臂采集 LeRobot v2/v3 格式数据集上传 Hub，并训练 ACT / Diffusion Policy / SmolVLA 上机自主抓放。',
          tip: '实战任务：**录制 50 + 50 条演示对比实验**——先录 50 条标准位姿训出基线抓取率，再追加 50 条覆盖随机物体偏角与桌布扰动，系统统计并对比 ACT 与 Diffusion Policy 的抓取成功率！',
        },
        {
          title: '终极毕业作品集核对清单（5 项硬件与 Sim2Real 硬核产出）',
          price: '毕业验收里程碑',
          recommended: true,
          summary:
            '① 一台亲手组装标定的 SO-101（或跑通 MuJoCo `trs_so_arm100`）；② Hub 开源 ≥50 条真机示范数据集；③ 微调 ACT 或 SmolVLA 的真机成功视频；④ 一份定量 Sim-to-Real 对比记录；⑤ 一篇硬件/电流环/奇异点故障深度复盘文章。',
        },
      ],
    },
  ],
};
