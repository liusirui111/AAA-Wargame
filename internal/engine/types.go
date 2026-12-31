package engine

type Cell struct {
	Nation    string `json:"nation,omitempty"`
	Terrain   string `json:"terrain"`
	Name      string `json:"name,omitempty"`
	Road      bool   `json:"road,omitempty"`
	Objective bool   `json:"objective,omitempty"`
	Owner     string `json:"owner,omitempty"`
	VP        int    `json:"vp,omitempty"`
	HQ        string `json:"hq,omitempty"`
	Sea       bool   `json:"sea,omitempty"`
	TownLevel int    `json:"townLevel,omitempty"`
}
type Unit struct {
	Nation string `json:"nation,omitempty"`
	// 借道中途让路后，暂存超过新落脚格的已走分钟，仅存于权威存档。
	TransitCredit int `json:"transitCredit,omitempty"`

	Waypoints  []int `json:"waypoints,omitempty"`
	Disruption int   `json:"disruption,omitempty"`
	Routed     bool  `json:"routed,omitempty"`
	// 本次跨格已有一次实际转向，到达或停军时清除。只保留在权威存档。
	RoutTurned   bool    `json:"routTurned,omitempty"`
	RoutTo       *int    `json:"routTo,omitempty"`
	RegroupUntil int     `json:"regroupUntil,omitempty"`
	AutoBarrage  bool    `json:"autoBarrage,omitempty"`
	AutoAim      bool    `json:"autoAim,omitempty"`
	XP           int     `json:"xp,omitempty"`
	General      int     `json:"general,omitempty"`
	Stance       string  `json:"stance,omitempty"`
	Until        int     `json:"until,omitempty"`
	Aim          int     `json:"aim"`
	ReadyAt      int     `json:"readyAt,omitempty"`
	CutOff       bool    `json:"cutOff,omitempty"`
	ID           string  `json:"id"`
	Name         string  `json:"name"`
	Side         string  `json:"side"`
	Kind         string  `json:"kind"`
	At           int     `json:"at"`
	HP           int     `json:"hp"`
	Morale       int     `json:"morale"`
	Supply       int     `json:"supply"`
	Path         []int   `json:"path"`
	Progress     float64 `json:"progress"`
	Fighting     bool    `json:"fighting"`
}
type Scenario struct {
	VictoryTarget int    `json:"victoryTarget,omitempty"`
	Theater       string `json:"theater,omitempty"`
	Name          string `json:"name"`
	Width         int    `json:"width"`
	Height        int    `json:"height"`
	Cells         []Cell `json:"cells"`
	Units         []Unit `json:"units"`
}

const (
	eventCombat    = "combat"
	eventMarchStop = "march-stop"
	eventRecruit   = "recruit"
	eventObjective = "objective"
)

// 只向受击方展示结算前后的本部数据，不记录来火方向和射手。
type Impact struct {
	Before       int  `json:"before"`
	After        int  `json:"after"`
	Organization int  `json:"organization"`
	Remaining    int  `json:"remaining"`
	Friendly     bool `json:"friendly,omitempty"`
}

type Event struct {
	Impact   *Impact `json:"impact,omitempty"`
	Audience string  `json:"audience,omitempty"`
	Category string  `json:"category,omitempty"`
	From     *int    `json:"from,omitempty"`
	At       *int    `json:"at,omitempty"`
	Minute   int     `json:"minute"`
	Text     string  `json:"text"`
	Calc     string  `json:"calc,omitempty"`
	// 开火取己方射手，受击取己方受击部队。历史战报不按名称或现有位置补编号。
	// 停军记录关联执行行军的己方部队，位置取停军当时所在格。
	UnitID string `json:"unitId,omitempty"`
}
type Contact struct {
	At     int    `json:"at"`
	Kind   string `json:"kind"`
	Minute int    `json:"minute"`
}
type IntelLog struct {
	Seen map[string]Contact `json:"seen"`
}
type Muster struct {
	Nation  string `json:"nation,omitempty"`
	Side    string `json:"side"`
	At      int    `json:"at"`
	Until   int    `json:"until"`
	ReadyAt int    `json:"readyAt"`
	Kind    string `json:"kind,omitempty"`
	RallyAt *int   `json:"rallyAt,omitempty"`
}

type ArmyStage struct {
	Mode string `json:"mode"`
	Line []int  `json:"line"`
}

// 只在己方视图中计算，与推进军令使用同一套判据。
type StageProgress struct {
	Reason string `json:"reason"`
	Ready  int    `json:"ready"`
	Need   int    `json:"need"`
	At     *int   `json:"at,omitempty"`
}

// 战斗读数由本方可见信息计算，不写入权威存档。
type BattleInfo struct {
	UnitID     string `json:"unitId"`
	At         int    `json:"at"`
	Width      int    `json:"width"`
	Supporting bool   `json:"supporting,omitempty"`
	Flank      bool   `json:"flank,omitempty"`
	Combined   bool   `json:"combined,omitempty"`
	Power      int    `json:"power"`
}

// 用阵营和槽号定位集团军。作战计划只包含该阵营可见的信息。
type Army struct {
	Sector    int            `json:"sector,omitempty"`
	Progress  *StageProgress `json:"progress,omitempty"`
	FireAt    *int           `json:"fireAt,omitempty"`
	Queue     []ArmyStage    `json:"queue,omitempty"`
	Doctrine  string         `json:"doctrine,omitempty"`
	ID        int            `json:"id"`
	Side      string         `json:"side"`
	Members   []string       `json:"members"`
	General   int            `json:"general"`
	Front     []int          `json:"front,omitempty"`
	Offensive []int          `json:"offensive,omitempty"`
	Mode      string         `json:"mode"`
	Paused    bool           `json:"paused"`
	Targets   map[string]int `json:"targets,omitempty"`
	Manual    []string       `json:"manual,omitempty"`
}
type ArmyOrder struct {
	Nation   string   `json:"-"`
	ArmyID   int      `json:"armyId"`
	Action   string   `json:"action"`
	UnitIDs  []string `json:"unitIds,omitempty"`
	BaseLine []int    `json:"baseLine,omitempty"`
	Line     []int    `json:"line,omitempty"`
	General  int      `json:"general"`
}

// 两方计数按值复制。已统计的零战损仍要显示，未公开的阵营则整个省略。
type CasualtyCount struct {
	HP      int `json:"hp"`
	Units   int `json:"units"`
	tracked bool
}

type Casualties struct {
	Blue CasualtyCount `json:"blue,omitzero"`
	Red  CasualtyCount `json:"red,omitzero"`
}

type State struct {
	Scenario
	NationLosses map[string]CasualtyCount `json:"nationLosses,omitempty"`
	Casualties        Casualties   `json:"casualties,omitzero"`
	CasualtiesSince   int          `json:"casualtiesSince,omitempty"`
	KindLosses        KindLosses   `json:"kindLosses,omitzero"`
	KindLossesSince   int          `json:"kindLossesSince,omitempty"`
	SectorLosses      SectorLosses `json:"sectorLosses,omitzero"`
	SectorLossesSince int          `json:"sectorLossesSince,omitempty"`

	// 掉队属于累计战损的一部分，单列统计，不从总账中扣除。
	AttritionLosses      Casualties `json:"attritionLosses,omitzero"`
	AttritionLossesSince int        `json:"attritionLossesSince,omitempty"`

	Settlement  *Settlement          `json:"settlement,omitempty"`
	Funds       map[string]int       `json:"funds,omitempty"`
	Battles     []BattleInfo         `json:"battles,omitempty"`
	Armies      []Army               `json:"armies,omitempty"`
	Musters     []Muster             `json:"musters,omitempty"`
	Intel       map[string]*IntelLog `json:"intel,omitempty"`
	Visible     []bool               `json:"visible,omitempty"`
	Contacts    []Contact            `json:"contacts,omitempty"`
	HoldSide    string               `json:"holdSide"`
	HoldMinutes int                  `json:"holdMinutes"`
	Minute      int                  `json:"minute"`
	Winner      string               `json:"winner"`
	Surrendered string               `json:"surrendered,omitempty"`
	Events      []Event              `json:"events"`
}
