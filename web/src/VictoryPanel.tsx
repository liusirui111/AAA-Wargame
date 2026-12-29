import { Castle, Flag, Hourglass, Map as MapIcon, Target } from 'lucide-react'
import { Modal } from './common'
import type { Room, Side, State } from './types'
import { factionFor, goalSummary, resolveSettlement, type Situation } from './victory'
import './victory.css'

type ScoreProps = { state: State; board: Situation; side: Side }

export function VictoryScore({ state, board, side, holdNotice }: ScoreProps & { holdNotice?: React.ReactNode }) {
  const { score, falls, bases, total, cities } = board
  const { scoreTarget, timeLimit, holdMinutes } = resolveSettlement(state)
  const names = factionFor(state)
  const neutral = total - score.blue - score.red
  const gap = (team: Side) => {
    const remaining = scoreTarget - score[team]
    return remaining > 0 ? '还差 ' + remaining + ' 分' : '已达标'
  }
  return (
    <div className="vp-score">
      <div className="vp-tally">
        <span className="vp-side blue" aria-current={side === 'blue'}>{names.blue}</span>
        <b>{score.blue}</b>
        <span className="vp-target">{scoreTarget ? <><Target size={14} />目标 {scoreTarget}</> : '控制分'}</span>
        <b>{score.red}</b>
        <span className="vp-side red" aria-current={side === 'red'}>{names.red}</span>
      </div>
      <div className="vp-bar" role="img"
        aria-label={names.blue + ' ' + score.blue + ' 分，中立 ' + neutral + ' 分，' + names.red + ' ' + score.red + ' 分'}>
        <i style={{ width: (100 * score.blue) / total + '%' }} />
        <i style={{ width: (100 * score.red) / total + '%' }} />
      </div>
      <div className="vp-row vp-remaining">
        <span>{scoreTarget > 0 ? gap('blue') : '分数线关闭'}</span>
        <span>{cities.length} 处据点 · {total} 分</span>
        <span>{scoreTarget > 0 && gap('red')}</span>
      </div>
      <div className="vp-settlement" title={goalSummary(state)}>
        {timeLimit > 0 ? (
          <span role="timer"><Hourglass size={13} />整局剩余 {Math.max(0, timeLimit - state.minute)} / {timeLimit} 战场分钟</span>
        ) : <span><Hourglass size={13} />整局不限时</span>}
        {holdNotice || (holdMinutes > 0 && (
          <span>
            {state.holdSide
              ? names[state.holdSide] + '已连续守时 ' + state.holdMinutes + ' / ' + holdMinutes + ' 分钟'
              : '过半连续守时 ' + holdMinutes + ' 分钟'}
          </span>
        ))}
        {!state.victoryTarget && !holdMinutes && <span>过半守时关闭</span>}
        {!state.winner && (state.victoryTarget
          ? <span title="在「离开战场」中确认投降。联机须有对手且本方全员同意。">全歼 · 主动投降</span>
          : <span>全歼取胜</span>)}
        {!!timeLimit && <span>到时仍未决胜才比分 · 同分平局</span>}
      </div>
      {bases.blue.length > 0 && (
        <div className="vp-row vp-bases">
          <b>{falls.red} / {bases.red.length}</b>
          <span><Castle size={13} />占领敌方中枢</span>
          <b>{falls.blue} / {bases.blue.length}</b>
        </div>
      )}
    </div>
  )
}

export function StrategyButton({ open, blocked }: { open: () => void; blocked: boolean }) {
  return (
    <button className="vp-strategy" aria-label="战略总图" aria-keyshortcuts="M" disabled={blocked}
      title={blocked ? '请先完成或取消预案和画线' : '战略总图 · M'} onClick={open}>
      <MapIcon size={15} />战略总图 <kbd>M</kbd>
    </button>
  )
}

export function VictoryPanel({ state, board, side, open, blocked }: ScoreProps & {
  open: () => void
  blocked: boolean
}) {
  return (
    <section className="vp-panel" aria-label="胜利点战况">
      <div className="vp-heading">
        <h2><Flag size={14} />胜利点</h2>
        <StrategyButton open={open} blocked={blocked} />
      </div>
      <VictoryScore state={state} board={board} side={side} />
    </section>
  )
}

export function surrenderStatus(room: Room, side: Side, id: string) {
  const team = room.players.filter((player) => player.side === side)
  const votes = team.filter((player) => room.surrenderVotes?.includes(player.id))
  const offline = team.filter((player) => !player.online).length
  return {
    seats: team.length,
    votes: votes.length,
    voted: votes.some((player) => player.id === id),
    offline,
    hasOpponent: room.solo || room.players.some((player) => player.side !== side),
  }
}

type Ballot = ReturnType<typeof surrenderStatus>

export function VoteBanner({ ballot, pending, open, withdraw }: {
  ballot: Ballot
  pending: boolean
  open: () => void
  withdraw: () => void
}) {
  const { votes, seats, voted, offline, hasOpponent } = ballot
  return (
    <div className="vp-banner" role="status">
      <span>
        <Flag size={14} />本方投降表决 <b>{votes} / {seats}</b>
        <span>还差 {seats - votes} 票</span>
        {offline > 0 && <span>{offline} 人离线</span>}
      </span>
      {voted ? (
        <button disabled={pending} onClick={withdraw}>撤回投票</button>
      ) : (
        <button disabled={pending || !hasOpponent} onClick={open}>{hasOpponent ? '参与表决' : '等待敌方加入'}</button>
      )}
    </div>
  )
}

export function SurrenderDialog({ ballot, name, solo, pending, close, confirm }: {
  ballot: Ballot
  name: string
  solo: boolean
  pending: boolean
  close: () => void
  confirm: () => void
}) {
  const { votes, seats, voted, offline, hasOpponent } = ballot
  const decisive = votes + 1 === seats
  return (
    <Modal title="确认投降" close={close}>
      <div className="modal-body vp-confirm">
        <h3><Flag size={19} />{name} · 主动投降</h3>
        {solo ? (
          <p>确认后本场推演立即结束，你将认输，电脑获胜。结算后可查看战役复盘。</p>
        ) : (
          <>
            <p>本方已有 {votes} / {seats} 票同意。所有保留席位都同意后，{name}投降，对方获胜。</p>
            {offline > 0 && <p>含 {offline} 个离线席位，须等队友重新加入后投票。</p>}
            <p>表决期间战场照常推进。全票通过前可以撤回。本方席位增减、掉线或被接管会清空表决。</p>
            <strong>{!hasOpponent ? '请等待敌方指挥官加入。' : decisive
              ? '这是最后一票，确认后将立即结束本局。'
              : '确认后还需 ' + (seats - votes - 1) + ' 票。'}</strong>
          </>
        )}
        <div className="vp-confirm-actions">
          <button onClick={close}>取消</button>
          <button className="vp-resign" aria-label="确认投降" disabled={pending || !hasOpponent || voted}
            onClick={confirm}>确认投降</button>
        </div>
      </div>
    </Modal>
  )
}
