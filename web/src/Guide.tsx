import { useId, useState } from 'react'
import { Binoculars, BookOpen, Crosshair, Flag, Layers, Map as MapIcon, Shield, Swords, Users } from 'lucide-react'
import { Modal, factions } from './common'
import './guide.css'

const chapters = [
  { id: 'first', title: '初次部署', icon: BookOpen, page: FirstOrders },
  { id: 'east', title: '东线战争', icon: MapIcon, page: EasternFront },
  { id: 'land', title: '桥头与集火', icon: Crosshair, page: LandBattle },
  { id: 'intel', title: '战场情报', icon: Binoculars, page: Intelligence },
  { id: 'orders', title: '兵种指令', icon: Swords, page: UnitOrders },
  { id: 'army', title: '集团军指挥', icon: Layers, page: ArmyCommands },
  { id: 'forces', title: '兵员与将领', icon: Shield, page: Forces },
  { id: 'marne', title: '马恩河开局', icon: Flag, page: Marne },
  { id: 'rooms', title: '联机与地图', icon: Users, page: Rooms },
] as const

function FirstOrders() {
  return (
    <>
      <div className="field-guide-rule">
        <Flag size={23} aria-hidden="true" />
        <div>
          <strong>先确认当前剧本的胜利条件</strong>
          <p>默认规则下，东线争 70 分或敌方全部战略中枢，马恩河等旧图需连续 120 个战场分钟控制过半据点。全歼也可结束战局。点击战场时钟可查看本局规则。</p>
        </div>
      </div>
      <ol className="field-guide-steps">
        <li>
          <strong>选好剧本和阵营</strong>
          <p>
            启动「战线1914.exe」默认进入西线。在大厅点「切换东线」进入 96×64 格的「东线战争」，点「切换西线」返回西线，也可点「选择战役」挑选剧本。单人推演由电脑指挥另一方，开局暂停。
          </p>
        </li>
        <li>
          <strong>先看全图，再放大当前战线</strong>
          <p>
            实战用方向键或中键、右键拖动地图，滚轮缩放，点小地图跳转。Windows 客户端按 <kbd>F11</kbd> 切换全屏。
          </p>
        </li>
        <li>
          <strong>先下令，再开钟</strong>
          <p>
            点选己方军标，左键预选目标格，再确认行军。右键目标格可直接下令。右键相邻友军可沿直线跨过一支或连续多支友军，在前方第一个空格落脚。途中逐格计时，落脚时每经过一格扣 1 补给，含落脚格。跨过两支友军共走三格，扣 3 补给。不足时扣至 0，仍可行军。
          </p>
        </li>
        <li>
          <strong>低速推进，看见敌情就调整</strong>
          <p>
            房主按 <kbd>空格</kbd> 暂停或继续。先用 1 倍速，看到敌军、路线受阻或补给中断时，暂停调整。
          </p>
        </li>
      </ol>
      <p className="field-guide-note">
        1 / 2 / 4 / 8 倍速每个现实秒推进 1 / 2 / 4 / 8 个战场分钟。东线胜利点随城市易手立即变化。
      </p>
    </>
  )
}

function EasternFront() {
  return (
    <>
      <div className="field-guide-rule">
        <Flag size={23} aria-hidden="true" />
        <div>
          <strong>1914 年 8 月 17 日 06:00 · 俄军对德奥联军</strong>
          <p>双方各有 50 分和 3 座战略中枢。默认分数线为 70 分。占齐敌方中枢或全歼敌军也可结束战局。俄军夺下 2 分的贡宾嫩，比分从 50∶50 变为 52∶48。德奥联军夺回后回到 50∶50。</p>
        </div>
      </div>
      <p>新开东线战局，选红方后还须选择德国或奥匈帝国。两国各自指挥本国部队，合计胜利分，共同对抗俄军。没有玩家指挥的国家由电脑接管。</p>
      <p className="field-guide-note">保持暂停，先按 <kbd>M</kbd> 打开战略总图，查看城市分值和中枢位置。回到战场预览并确认战区编组，先稳住两线，再择一路推进。</p>
      <table className="field-guide-keys">
        <caption>第一局 · 北中南三路</caption>
        <tbody>
          <tr><th scope="row">北线</th><td>俄军用近卫骑兵师侦察贡宾嫩，步炮跟进。德奥联军在贡宾嫩接敌，留兵防守柯尼斯堡。</td></tr>
          <tr><th scope="row">中线</th><td>俄军守住华沙，先查坦能堡或罗兹方向。德奥联军保住波森，从坦能堡与罗兹附近择一处试探。</td></tr>
          <tr><th scope="row">南线</th><td>俄军以罗夫诺为后方，侦察伦贝格或普热梅希尔。德奥联军守伦贝格和克拉科夫，沿路支援。</td></tr>
        </tbody>
      </table>
      <p className="field-guide-note">在「离开战场」里点「主动投降」并确认。单人确认后结束，联机须有敌方席位和本方所有保留席位同意，离线席位也计入。全票前可撤回，表决期间照常推进。</p>
    </>
  )
}

function LandBattle() {
  return (
    <>
      <div className="field-guide-rule">
        <Crosshair size={23} aria-hidden="true" />
        <div>
          <strong>试着用两路步骑和一门炮夺下榆石桥</strong>
          <p>
            选择「桥头反击战」协约国，按 <kbd>Z</kbd> 看桥头。点「一键按战区编组」，核对预览后点「确认编组」，按 <kbd>2</kbd>
            ，切换稳进和强攻，对照右侧的火力变化。
          </p>
        </div>
      </div>
      <ol className="field-guide-steps">
        <li>
          <strong>先看有多少部队能打上去</strong>
          <p>
            每个目标格的正面由地形决定。桥梁容纳 1 支步骑，城镇、森林、丘陵和战壕 2 支，平地 3
            支。超出正面的部队按 45% 火力支援，炮兵不占正面。
          </p>
        </li>
        <li>
          <strong>让步骑从两侧压上，再调炮火</strong>
          <p>
            从互不相邻的格子贴近同一敌军，夹击的步骑火力加 20%。炮兵与步骑同打一个目标，双方兵种均加
            15%。选中集团军，按住 <kbd>Ctrl</kbd>{' '}
            右键点目视敌军，或点「交战」中的目标集火。再点一次解除。成员只在射程内转火，敌军离开或失去视野后恢复自动选敌。
          </p>
        </li>
        <li>
          <strong>用组织换时间</strong>
          <p>
            绿色条是兵力，青色条是组织。稳进、均衡、强攻每次开火消耗 1、3、6 点组织，火力分别为
            85%、100%、120%。组织低于 50 时火力下降，归零就会溃退，自动寻找可达的己方城镇据点。
            到城后开始重整。撤退途中仍会受击，必要时可提前按 <kbd>R</kbd> 撤离。
          </p>
        </li>
      </ol>
      <table className="field-guide-keys">
        <caption>战场快捷键</caption>
        <tbody>
          <tr>
            <th scope="row">
              <kbd>Z</kbd> / <kbd>J</kbd>
            </th>
            <td>轮看交战点 / 显示射击方向和正面宽度。红点为单格桥面，两枚黄点为两支部队的正面。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>L</kbd> / <kbd>E</kbd>
            </th>
            <td>查看补给 / 切到下一支独立待命部队。选中己方部队后可看已知地形上的补给路线估计。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>V</kbd> / <kbd>X</kbd>
            </th>
            <td>切换微缩兵模与军标 / 拉近看当前战线。远景自动简化显示。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>D</kbd> / <kbd>F8</kbd>
            </th>
            <td>按住 D 暂时移开兵模和图线，查看桥梁与战壕。F8 收起或展开右侧栏，战场时钟照常运行。</td>
          </tr>
        </tbody>
      </table>
    </>
  )
}

function Intelligence() {
  return (
    <>
      <p>地形、道路和桥梁始终可读，据点归属和控时公开。同阵营共享视野。进入雾区前，先看情报是否仍然有效。</p>
      <div className="field-guide-rule">
        <Flag size={23} aria-hidden="true" />
        <div>
          <strong>控制城镇可维持一圈视野</strong>
          <p>
            己方控制的城镇据点照亮本格和相邻六角格。部队走过后，只要格子脱离所有己方部队和城镇视野，就会立即重新起雾。
          </p>
        </div>
      </div>
      <dl className="field-guide-intel">
        <div>
          <dt>
            <i className="field-guide-swatch live" aria-hidden="true" />
            当前接触
          </dt>
          <dd>看得到敌军的兵种、位置与粗略兵力。利用己方观测给炮兵提供目标。</dd>
        </div>
        <div>
          <dt>
            <i className="field-guide-swatch lost" aria-hidden="true" />
            最后目击
          </dt>
          <dd>标记停在上次看见的位置，最多保留 60 个战场分钟。旧格重新被看清且无人时，标记会清除。</dd>
        </div>
        <div>
          <dt>
            <i className="field-guide-swatch fog" aria-hidden="true" />
            当前视野之外
          </dt>
          <dd>地图没有实时敌情。先让骑兵重新观察，再派主力过河或将炮火打向推测位置。</dd>
        </div>
      </dl>
      <p className="field-guide-note">
        基础视距按六角格计算，步兵 2 格、骑兵 3 格、炮兵 1 格。高地加 1 格，骑兵侦察再加 2
        格，留意林地与战壕中的隐蔽部队。
      </p>
    </>
  )
}

const units = [
  {
    kind: 'infantry',
    mark: '×',
    title: '步兵 · 掘壕',
    detail: '选好守点位置后原地构筑，30 个战场分钟后生效。移动会解除姿态。',
  },
  {
    kind: 'cavalry',
    mark: '／',
    title: '骑兵 · 侦察',
    detail: '到观察位置后展开侦察，维持 45 分钟，消耗 15 补给，冷却 90 分钟。',
  },
  {
    kind: 'artillery',
    mark: '●',
    title: '炮兵 · 直射与区域炮击',
    detail:
      '直射 1–3 格，自动攻击己方目视敌军，贴身火力减弱。区域炮击瞄准 2–4 格，校射 8 分钟，耗 25 补给，从下令起冷却 30 分钟。中心格基础伤害 11，邻格 5。手动盲射无命中情报。目标邻格有友军须再次确认，校射期间进入的友军也可能受伤。自动炮击只打目视敌军，会避开友军。',
  },
] as const

function UnitOrders() {
  return (
    <>
      <div className="field-guide-units">
        {units.map(({ kind, mark, title, detail }) => (
          <article key={kind}>
            <h4>
              <span className="field-guide-counter" data-kind={kind} aria-hidden="true">
                {mark}
              </span>
              {title}
            </h4>
            <p>{detail}</p>
          </article>
        ))}
      </div>
      <table className="field-guide-keys">
        <caption>选中己方部队后的指令</caption>
        <tbody>
          <tr>
            <th scope="row">
              行军
            </th>
            <td>左键预选目标格后确认，右键可直接下令。东西线均可按 <kbd>M</kbd> 打开战略总图。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>Q</kbd> 兵种能力
            </th>
            <td>点击底部对应指令也可发动。区域炮击要选目标格并确认。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>R</kbd> 撤离
            </th>
            <td>选相邻可通行的空格并确认。途中仍可能受击。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>S</kbd> 停止
            </th>
            <td>停止行军或解除当前姿态。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>Esc</kbd> 取消
            </th>
            <td>取消当前选目标操作。</td>
          </tr>
        </tbody>
      </table>
      <p className="field-guide-note">
        接敌停步时，用撤离拉开距离。保持与己方据点的补给连通。
      </p>
    </>
  )
}

function ArmyCommands() {
  return (
    <>
      <div className="field-guide-plans">
        <article>
          <h4>先编组，再画线</h4>
          <p>
            实战左键拖动框选己方部队，点「创建集团军」或按 <kbd>G</kbd>。用 <kbd>1–8</kbd>{' '}
            选军，再点「防线」或「进攻线」。
          </p>
        </article>
        <article>
          <h4>框选后直接画线</h4>
          <p>
            框选部队后直接点「防线」或「进攻线」，左键拖绘，松手即下令。有空槽时会自动编组。按 <kbd>Esc</kbd>{' '}
            或右键取消未提交的画线。
          </p>
        </article>
      </div>
      <table className="field-guide-keys">
        <caption>集团军命令</caption>
        <tbody>
          <tr>
            <th scope="row">
              <kbd>H</kbd> 将军模式
            </th>
            <td>
              点右侧「指挥」，选择集团军和「主攻」或「固守」。点旗标换目标，可切换集中、均衡、展开。金色虚线为预案。点「排在后面」再确认可追加阶段，直接换令会覆盖原计划并召回手动部队。
            </td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>Shift</kbd> 拖画
            </th>
            <td>
              已有计划时，从空地按住 Shift 左拖可追加进攻线。用 Shift + F 追加防线，Shift + A
              追加进攻线。当前阶段加后续阶段最多四段。直接按 F 或 A 重画会替换整套计划。
            </td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>Shift</kbd> 右键
            </th>
            <td>选军时追加单点进攻。选一支部队时，先右键行军，再用 Shift 右键追加最多六个途经点。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>Ctrl + Z</kbd>
            </th>
            <td>撤回最后一段或末站。将军模式有未提交预案时只撤销预案。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>Shift + Enter</kbd>
            </th>
            <td>
              提前进入下一阶段。正常每五分钟检查一次，沿线据点归我方、前沿站稳且过半可用步骑就位时自动换线。点阶段编号可定位。
            </td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>T</kbd> 自动炮击
            </th>
            <td>
              新开局双方炮兵和新征炮兵默认开启。未选兵时控制全军，选中后只控制该部、选区或集团军。数字表示已开启数和可操作炮兵数，不含溃退炮兵。重整期间可预设开关。自动校射期间按 Q
              可改为手动指定目标。
            </td>
          </tr>
          <tr>
            <th scope="row">按战区编组</th>
            <td>按驻地预览全部己方部队，核对后点「确认编组」。名单变动时先点「重新核对」。原行军路线、进度和续站保留。按 1、2、3 选军。已有编制或将领时不再显示。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>F</kbd> 防线
            </th>
            <td>沿线部署并补位。到达目标的步兵掘壕。重画防线会清除旧进攻线。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>A</kbd> 进攻线
            </th>
            <td>向目标线推进。已有防线会保留作出发参考。选中一军时，右键单击一格可令全军集结。</td>
          </tr>
          <tr>
            <th scope="row">
              <kbd>S</kbd> 暂停计划
            </th>
            <td>保留图线，停止计划行军，战斗继续。再按一次恢复。</td>
          </tr>
          <tr>
            <th scope="row">恢复计划</th>
            <td>继续执行图线，临时手操的部队重新跟随。</td>
          </tr>
          <tr>
            <th scope="row">清除计划</th>
            <td>移除图线，停止计划行军，保留编制。</td>
          </tr>
          <tr>
            <th scope="row">解散</th>
            <td>解除编组，部队回到独立指挥。</td>
          </tr>
        </tbody>
      </table>
      <p className="field-guide-note">
        <kbd>Shift</kbd> 点友军可增减选区，<kbd>Ctrl+A</kbd> 全选己方，<kbd>B</kbd>{' '}
        切换框选。要在已有计划时加框部队，先按 B，再按住 Shift 拖框。<kbd>C</kbd>{' '}
        定位所选部队。触屏默认拖图，先点「框选」再圈部队。单点成员下令可临时手操。
        选中手操成员点「本部归队」可停止该部手动行军，其他成员保持原令。集团军暂停时，单支归队不会恢复整个计划。
        在「战区总览」暂停计划时，辖内自动行军的部队会停止，本段进度清零。恢复计划会重新计算路线，也会恢复此前单独暂停的集团军。战区暂停和恢复都保留手操部队的路线与途经点。
        固守时在「详情」点「调整防线」，可将首端或尾端延长、缩短一格。确认前可查看理论缺口变化，调整后保留手操、暂停和后续阶段。
        部队列表可按兵种和状态筛选，点「选中结果」选择当前列表，再按 C 查看分布。重置筛选会保留当前战区。
        「低补给」只列出补给不足 30 点且补给线畅通的部队。要查看补给线被切断的部队，请选「断供」。
        「据点」页可筛选「己方空防」和「邻敌」。在途援军和溃退部队不算驻军，邻敌只统计相邻六格内当前目视的敌军。
      </p>
    </>
  )
}

function Forces() {
  return (
    <div className="field-guide-topics">
      <article>
        <h4>回城重整，花军费补员</h4>
        <p>组织归零会溃退。部队找到可达的己方城镇据点后，入城重整 30 个战场分钟。选中缺员部队，在经验条下展开「补员」，查看报价后点「补满」或「补员」。每花 1 军费补 1 兵力，上限 100。</p>
        <p>部队列表可筛选「可补员」。补员面板默认按可用军费和缺员数报价，也可手填数量。核对剩余共享军费后再确认，点「重置」恢复最大可补数量。</p>
        <p>补员须驻在己方城镇据点，停下行军或撤离，脱离交战，等炮击或重整结束。双方开局各 100 军费，每战场小时按当时控制的城镇据点每座收入 5。顶栏余额和补员战报仅本阵营可见，终局也一样。</p>
      </article>
      <article>
        <h4>点击城市，选择兵种</h4>
        <p>
          点击地图上的己方城镇，或打开「据点」页。一级城镇可招步兵（45 分钟），二级增招骑兵（60 分钟），三级还能招炮兵（90 分钟）。
          训练完成后优先部署在本格，再找相邻可通行的空格。没有合适位置时等待。新部队初始为 70 兵力、75
          士气、80 补给。
        </p>
        <p>
          同一城镇从开训起冷却 180 分钟。每方同时最多训练 2 支，在场部队和训练队伍共占 32
          个名额。城镇易主会取消未部署的训练。
        </p>
      </article>
      <article>
        <h4>查看交战地点的战报</h4>
        <p>交火时，气泡比较本轮向同一格直射的己方总兵力与该格目视敌军的估计区间。高于上限显示「优」，低于下限显示「劣」，区间内含两端显示「≈」。局部兵力对比不能预测胜负。点气泡看本轮损失，展开「查看伤害计算」核对细节。黄环和红色叹号提醒你留意部队组织度。</p>
      </article>
      <article>
        <h4>多支部队一起走</h4>
        <p>按 B 框选，或在部队列表点「选待命」。点「分散行军」，选目的地中心，核对绿点后确认。各部队会分开落脚。想保留原路线再加一站，用「批量续站」。</p>
      </article>
      <article>
        <h4>把将领调到合适的部队</h4>
        <p>
          每方有 3
          名将领，每人只能指挥一支独立部队或一个集团军。独立部队从详情下方任命，集团军从集团军控制栏任命，全体成员获得该将领的加成。成员离开集团军时解除这项加成。
        </p>
        <table className="field-guide-keys">
          <caption>将领加成</caption>
          <tbody>
            <tr>
              <th scope="row">进攻</th>
              <td>攻击伤害 +15%</td>
            </tr>
            <tr>
              <th scope="row">防御</th>
              <td>受到的伤害 −15%</td>
            </tr>
            <tr>
              <th scope="row">后勤</th>
              <td>每轮开火少消耗 2 点补给</td>
            </tr>
          </tbody>
        </table>
      </article>
      <article>
        <h4>老兵经验</h4>
        <p>
          经验为 0 至 100。每轮对可见敌军直接开火 +5，受到伤害 +3。每满 25 点，攻击伤害提高 5%，满级提高 20%。
        </p>
      </article>
    </div>
  )
}

function Marne() {
  return (
    <>
      <p>
        大会战开局先缩小地图，对照拉费泰桥、蒂耶里堡桥和多尔芒桥的位置。选一条主攻路线，派骑兵观察，步兵与炮兵跟进，再从后方城镇训练步兵补位。
      </p>
      <p className="field-guide-note">
        以下番号与路线适用于小剧本「马恩河战役」。双方开局各有两处据点，中央的拉费泰桥是中立据点。
      </p>
      <div className="field-guide-plans">
        <article data-side="blue">
          <h4>{factions.blue} · 蓝方</h4>
          <ol>
            <li>让英军骑兵旅到中央南岸桥头展开侦察，英军远征军与协约野战炮群在南岸跟进。</li>
            <li>敌方兵力稀少时争取夺桥，让步兵接守和掘壕，炮兵留在后方。</li>
            <li>中央重兵集结时保留预备队，由法军第六军看西桥、法军第五军看东桥，择一侧推进。</li>
          </ol>
        </article>
        <article data-side="red">
          <h4>{factions.red} · 红方</h4>
          <ol>
            <li>让德军近卫骑兵旅观察中央北岸，德军第三军与德军野战炮群跟进。</li>
            <li>对方先到时，用侦察确认桥上和南岸兵力。炮兵支援后，再决定是否用步兵反抢。</li>
            <li>中央受压时，让德军第二军与第九军关注侧翼。守住利济和蒂耶里堡，留一支步兵应对绕行。</li>
          </ol>
        </article>
      </div>
      <p className="field-guide-note">
        占领后仍要看住桥头与补给。部队离开不会立刻丢点，敌军进入就能夺走据点并改变控时。
      </p>
    </>
  )
}

function Rooms() {
  return (
    <div className="field-guide-topics">
      <article>
        <h4>Windows 客户端</h4>
        <p>单人推演可离线游玩。创建多人房间或加入朋友的房间需要联网。</p>
      </article>
      <article>
        <h4>邀请与分工</h4>
        <p>
          多人联机创建房间后，分享 6
          位房间码或邀请链接。新东线可与好友分别指挥德国和奥匈帝国，共享视野和胜负，各自下令。其他剧本和未记录国家的东线旧存档仍按阵营共享指挥权。
        </p>
      </article>
      <article>
        <h4>保留席位与主动退出</h4>
        <p>
          暂离时选「保留席位并返回大厅」，回到同一客户端用「继续上局」。房主断线会暂停推演，主动释放席位时房主身份转交给剩余玩家。
        </p>
      </article>
      <article>
        <h4>换一张战场</h4>
        <p>在大厅点「选择战役」，可切换东线战争、马恩河大会战、马恩河战役及其他旧剧本。</p>
      </article>
      <article>
        <h4>导入自制地图</h4>
        <p>
          地图工坊新图默认 84×54 格，最大 96×64 格，双方合计最多 64 支部队。导入 JSON
          后点「使用此地图」，即可用它开始推演或创建房间。
        </p>
      </article>
    </div>
  )
}

export default function Guide({ close }: { close: () => void }) {
  const [chapter, setChapter] = useState<(typeof chapters)[number]>(chapters[0])
  const heading = useId()
  const Page = chapter.page

  return (
    <Modal title="战地指挥手册" close={close} large>
      <div className="field-guide">
        <nav aria-label="手册章节" className="field-guide-nav">
          {chapters.map((entry) => {
            const { id, title, icon: Icon } = entry
            return (
              <button
                type="button"
                key={id}
                aria-current={id === chapter.id ? 'true' : undefined}
                onClick={() => setChapter(entry)}
              >
                <Icon size={17} aria-hidden="true" />
                {title}
              </button>
            )
          })}
        </nav>
        <section key={chapter.id} tabIndex={0} aria-labelledby={heading} className="field-guide-page">
          <h3 id={heading}>{chapter.title}</h3>
          <Page />
        </section>
      </div>
    </Modal>
  )
}
