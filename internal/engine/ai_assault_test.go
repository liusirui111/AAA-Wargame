package engine

import (
	"encoding/json"
	"os"
	"os/exec"
	"testing"
)

func assaultEastMap(t *testing.T) Scenario {
	t.Helper()
	cmd := exec.Command("node", "--experimental-strip-types", "--input-type=module", "-e",
		"import {easternFront} from './east.ts'; process.stdout.write(JSON.stringify(easternFront))")
	cmd.Dir = "../../web/src"
	data, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var m Scenario
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestAIAssaultEast(t *testing.T) {
	if os.Getenv("WARGAME_AI_EAST") != "1" {
		t.Skip("Requires WARGAME_AI_EAST=1 and Node 24")
	}
	m := assaultEastMap(t)
	before, after := New(m), New(m)
	p, force := newAIPlan(before.ViewFor("blue"), "blue")
	p.advanceVictory(force)
	before.applyAIOrders("blue", p.orders)
	after.plan("blue", nil)

	// 同一轮战略分配中，原本夺取因斯特堡的步兵从守军另一侧接敌，接应部队改为直接进城。
	const town, defender = 1477, 1577
	if assaultDestination(t, before, "b8") != town || before.distance(assaultDestination(t, before, "b7"), town) != 1 ||
		assaultDestination(t, after, "b7") != town {
		t.Fatal("The flank maneuver must hand the original objective to its supporting infantry")
	}
	lead := campaignUnit(t, after, "b2")
	flank := assaultDestination(t, after, "b8")
	if lead.Kind != "cavalry" || len(lead.Path) < 2 || lead.Path[len(lead.Path)-1] != defender ||
		after.distance(flank, defender) != 1 || after.distance(flank, lead.Path[len(lead.Path)-2]) < 2 {
		t.Fatalf("Expected separate cavalry and infantry approaches to %d, got %v and %d", defender, lead.Path, flank)
	}
	if gun := campaignUnit(t, after, "b9"); gun.Stance != "barrage" || gun.Aim != defender {
		t.Fatal("Expected artillery covering the same visible garrison")
	}
	if guard := campaignUnit(t, after, "b6"); guard.Stance != "dig" || len(guard.Path) != 0 {
		t.Fatal("The assault must leave the garrison in place")
	}
}

func TestAIAssaultGrand(t *testing.T) {
	if os.Getenv("WARGAME_AI_GRAND") != "1" {
		t.Skip("Requires WARGAME_AI_GRAND=1 and Node 24")
	}
	m := aiMeasuredField(t)
	before, after := New(m), New(m)
	p, force := newAIPlan(before.ViewFor("blue"), "blue")
	p.advanceFronts(force)
	before.applyAIOrders("blue", p.orders)
	after.plan("blue", nil)

	// 保持步兵攻桥，炮位按对岸守军的位置计算，不能只覆盖桥面。
	const bridge, defender = 2086, 2002
	oldGun, gun := assaultDestination(t, before, "b22"), assaultDestination(t, after, "b22")
	if assaultDestination(t, after, "b20") != bridge || before.distance(oldGun, defender) != 4 ||
		after.distance(gun, defender) != 3 || after.distance(gun, bridge) != 2 {
		t.Fatalf("Expected rear artillery support across the bridge, got %d -> %d", oldGun, gun)
	}
}

func assaultDestination(t *testing.T, s *State, id string) int {
	t.Helper()
	u := campaignUnit(t, s, id)
	if len(u.Path) == 0 {
		t.Fatalf("Expected a movement order for %s", id)
	}
	return u.Path[len(u.Path)-1]
}
