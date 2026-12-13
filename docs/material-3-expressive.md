# Material 3 Expressive 界面约定

本项目使用第三方 `@m3e/react` 和必要时的 `@m3e/web` 组件构建 Material 3 Expressive 界面。M3E 是独立的第三方实现，不代表 Google 官方组件或产品。

## 组件引入

- 按组件从 `@m3e/react/...` 子路径导入，便于 Next.js 按路由打包和 tree shaking；不要在全站入口导入整套组件。
- 仅当 React binding 缺少所需能力时，才按需从 `@m3e/web/...` 使用 Web Component。避免重复注册自定义元素或在整个应用中无条件加载组件。
- 根据交互语义选择组件：相关动作适合 Button Group 时使用分组；主动作加附属菜单适合 Split Button 时再使用拆分按钮。导航链接保留原生 `Link` / `<a>` 语义，不为组件覆盖率改成按钮。
- 卡片、导航和 Henguren 特有的信息层级可保留项目自己的结构，使用 M3E 的主题 token、形状、排版、尺寸层级和交互状态来呈现。
- Snackbar 等已有稳定业务 API 可以继续负责消息队列和生命周期，由组件层承载 M3E 外观。

普通自定义 `.md-card` 与 M3E Filled Card 统一使用 `surface-container-highest` 背景，无描边和静止阴影。设置、开发者选项和数据管理中的连续内容使用标题、间距与分隔线，避免逐项嵌套卡片；离线统计使用等高原生布局。独立浮出面板（如 Pride 选色）保留 Elevated 的 `surface-container-low`。页面渐变保留。

## 主题

`M3eTheme` 是 Material 主题的唯一核心来源，负责 Dynamic Color 与 Material 主题 token。主题设置层只处理用户偏好及兼容：preset、seed color、light / dark / system、localStorage、主题预览和 Pride Colors。旧设置中的 `system` 映射到 M3E 的 `auto`，读取和迁移时保留用户已有的主题、种子色和模式。

优先使用 M3E 的 Dynamic Color、2025 color spec、`DynamicScheme`、contrast、density、theme variant 和 expressive motion 能力。不要再维护第二套完整 palette generator 或手工推导 surface container 色阶。Pride Colors 若超出标准 DynamicScheme 表达范围，只在 `M3eTheme` 输出上集中覆盖少量语义 token。

主题首屏应在水合前应用已保存的模式和 seed color，避免先显示默认配色再切换。light / dark / auto 均应跟随同一套用户设置与预览流程。

当前使用 M3E 2.9.1。首屏缓存只保存 `M3eTheme` 已生成的色彩 token；缓存不匹配时等待原生主题就绪，不自行生成配色。2.9 的顶层 `auto` 会优先读取 inline `color-scheme`，因此设置层在切换到系统模式时将其恢复为 `light dark`，再请求原生主题更新。

该版本的 Button Group 会在初始化时设置 radio 状态，而后续选中变化可能只更新 pressed 状态。主题模式按钮集中显式绑定字符串 `aria-checked="true/false"`，避免 React 19 对自定义元素的布尔属性写入空值；多选 FilterChip 也显式使用 checkbox 语义。Snackbar 的 React 导出是命令式服务，现有通知 API 使用按需注册的 `m3e-snackbar` 保持受控生命周期。Option 暂无辅助文本槽，课文难度菜单保留说明，并通过 `value` 槽单独显示所选名称。

单选 Button Group 通过 `button-group-keyboard.ts` 补齐方向键、Home/End 与单一 Tab 入口；打印释义语言使用 `multi` 模式和原生 toggle button 的 `aria-pressed`，避免组件初始化时将 checkbox role 改写为 button 后再被 React 覆盖。

单选按钮和 chip 的 `beforeinput` 阻止再次点击已选项而取消选中，避免受控状态与组件内部状态分离。M3E Snackbar 是单例呈现；PWA 更新提示在普通通知活动期间暂停呈现，通知结束后恢复，更新业务状态不变。

表单 Dialog 使用稳定的受控实例，移除旧组件的重建 key 和重开定时器。M3E 2.9 的 focus trap 无法完整发现跨嵌套槽的原生输入，集中式 `Dialog` 适配器等待原生 `show()` 并用 `focusWhenReady` 进入首个控件，补齐首尾 Tab 环绕；浏览器原生模态仍使背景不可交互，Escape 与回焦沿用 M3E 生命周期。无表单 Dialog 保留原生 focus trap。

移动导航中的账户菜单和同步面板位于 Dialog 内。M3E 2.9 的 Escape 会继续向父 Dialog 冒泡，因此局部捕获处理只关闭当前弹层并回焦，避免一次 Escape 同时关闭菜单与导航。同步设置改为居中的 M3E Dialog，保留现有业务 API；移动导航打开同步设置后收起，关闭时焦点返回导航按钮。

形状、强调排版和弹簧动画遵循 [Material 官方 Expressive 介绍](https://m3.material.io/blog/building-with-m3-expressive)与[Motion 规范](https://m3.material.io/styles/motion)，Web 实现由第三方 M3E 提供。

## 表单与可访问性

M3E NavItem 的伪链接会在普通 React 点击监听前激活，导致整页导航。Shell 在点击捕获阶段阻止该默认行为并调用 Next router，保留带修饰键的链接操作和页面布局实例。

桌面使用 compact `M3eNavRail`，移动端使用 expanded rail 放在原生模态 `M3eDialog` 中。评估过 `M3eDrawerContainer`：它是管理自身内容滚动和侧边槽的布局原语，未提供 Dialog 的原生 Escape/焦点返回生命周期。这里保留当前页面滚动结构与模态键盘行为，不为换容器改写整个 Shell 布局。

表单优先保留原生 HTML 控件的语义与浏览器行为，并通过 `M3eFormField` 提供标签、辅助说明、错误文本和视觉样式。文本、数字、密码、textarea、radio、checkbox、range 等控件仍使用与其任务匹配的原生 input；关联可见标签、错误状态、键盘操作和触控目标。只有在确有合适 M3E 控件且行为相符时才采用专用组件。

迁移 Dialog 时保留受控开关、取消/确认含义、焦点进入与返回、Escape 行为和屏幕阅读器标题关联。自定义 Navigation 保留既有导航层级与移动端抽屉行为，并确保 `aria-current`、键盘焦点和触控范围清楚。动画遵循 M3E expressive motion token，并尊重 `prefers-reduced-motion`。

## 项目边界

这是 Next.js App Router 的 local-first PWA。UI 迁移不改变 IndexedDB、localStorage、离线缓存、Service Worker、OAuth、云端同步、i18n、onboarding、开发者模式、typed routes 或学习业务逻辑。浏览器 API 仍留在 Client Components 或 client-only 模块；不为换组件库重写 Server / Client Component 边界。

Material Symbols Rounded 继续使用项目生成的本地字体子集，不改用 CDN。新增图标仍按 README 中的生成流程更新配置与产物。

## Button Group 尺寸

组与子按钮显式使用相同 `size`。练习、打印、错题本和设置页的关联组与英语翻译一致，采用 small（40px），预留 48px 触控层和焦点空间。按钮组按内容定宽，窄屏减少横向留白。长筛选与旗帜保持单行滚动，双语标签可在按钮内换行，同一组按钮保持相连。单词、注释和英语答题区最大宽度为 54rem，释义与原句采用 Body Large，操作标签采用 Label Large。

## 练习与设置的操作层级

- 高中版侧栏和移动导航依次展示单词测试、课文测试、英语翻译和课下注释。
- 单词测试按册选择单元，可同时使用自定义词表。选择来源且题量有效后才能开始。错题本的搜索、来源、掌握度与复习操作限于单词视图，按测试查看时展示完整批次。打印时仅默写原词可用首字母提示。
- 课下注释优先展示未完成的练习。开启新一轮前需确认替换，已提交的答题记录保留。设置区显示当前范围内实际可练的题数，复习记录可从页首进入。
- 单词测试页直接保存最近一次有效的自定义题量、释义语言、首字母提示和手滑判定，沿用原有本机设置。错题本同步操作统一在导航中的同步面板管理。
- 设置按阶段与外观、同步与引导、数据管理和高级选项分组。Pride Color 保持默认隐藏，仅通过问号入口展开，Escape 收起并回焦。HCT 选择器要求完整的六位 HEX 颜色值。
- 切换单词测试视图时面板小幅移入，换题、反馈、筛选视图和复习详情只淡入变动内容。启用减少动态效果时跳过这些过渡。
- 单词、课文与英语填空有留空时，第一次提交提示确认，再次提交才判题。可交替使用回车、空输入框中的空格和提交按钮。修改内容后需重新确认。已填部分正常判分，未填部分记错。
- 整句翻译可重复使用 Ctrl / ⌘ + 回车或「对照译文」确认留空，普通回车仍用于换行。查看参考译文后需自评才计入成绩。

## 主题切换动效

手动切换深浅色、跟随系统模式或预览主题色时，通过浏览器 View Transition 在 M3E 完成主题更新后淡入新画面。透明度使用 M3E 的 default Effects 动效 token，不采用空间回弹。首次应用主题不播放动画；减少动态效果或浏览器不支持 View Transition 时直接更新主题。快速连续切换会跳过上一段动画，最终以最新选择为准。操作系统自身的模式变化仍由 M3E auto 模式管理。

快速切换或取消颜色预览时，每次主题请求都会使旧过渡回调失效；即使动画被跳过，旧回调也不会覆盖最新选择。组件卸载后同样不再应用排队的主题更新。

## 功能导览动效

气泡与高亮框切换位置及尺寸时使用 M3E 的 `default-spatial` 弹簧 token，步骤内容淡入使用 `fast-effects` token；操作按钮使用 M3E Button 自带的状态与动效。页面定位不叠加浏览器自己的平滑滚动曲线，手动滚动或改变窗口尺寸时立即跟随目标，避免高亮框拖尾。减少动态效果模式下不播放导览位移和淡入动画。最后一步仅保留“上一步”和“开始学习”，仍可使用 Escape 退出。

## 课下注释动效

开始或继续练习、换题、看结果和切换复习面板时，使用页面内 View Transition。换题只切换题卡并用 M3E 的 fast Spatial token 做小幅位移，其他内容变化沿用 Effects token。题卡入场与反馈淡入也为不支持 View Transition 的浏览器提供过渡。

练习使用 M3E 波浪进度条。保存作答后按默认 Effects token 平滑更新进度，读屏使用实际保存的进度。结果页显示完成的直线进度，系统开启减少动态效果时使用直线并立即更新。按钮和展开面板沿用组件反馈，静态卡片悬停保持平面。
