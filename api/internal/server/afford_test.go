package server

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// The cases web/src/lib/funding.test.ts checks too.
func TestCheckFunding(t *testing.T) {
	type row struct {
		ID         string    `json:"id"`
		MoveTo     *string   `json:"moveTo"`
		Dues       []*string `json:"dues"`
		Impossible bool      `json:"impossible"`
		Next       int64     `json:"next"`
		NextOwn    int64     `json:"nextOwn"`
		StartsOn   *string   `json:"startsOn"`
	}
	type answer struct {
		Fits   bool   `json:"fits"`
		Spare  int64  `json:"spare"`
		NextOn string `json:"nextOn"`
		Rows   []row  `json:"rows"`
	}
	var cases []struct {
		Now      string       `json:"now"`
		Som      float64      `json:"som"`
		Payday   int          `json:"payday"`
		Capacity Capacity     `json:"capacity"`
		Plans    []StoredPlan `json:"plans"`
		Want     answer       `json:"want"`
	}
	path := "testdata/funding.json"
	if other := os.Getenv("FUNDING_CASES"); other != "" {
		path = other
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &cases); err != nil || len(cases) == 0 {
		t.Fatal(len(cases), err)
	}
	moved, impossible := 0, 0
	for n, c := range cases {
		f, ok := checkFunding(c.Plans, c.Capacity, &Rate{Som: c.Som}, c.Now, c.Payday)
		got := answer{f.fits, f.spare, f.nextOn, []row{}}
		for _, r := range f.rows {
			out := row{r.plan.ID, nil, []*string{}, r.impossible, r.next, r.nextOwn, optional(r.startsOn)}
			shown := r.plan
			if r.moved != nil {
				shown, out.MoveTo = *r.moved, r.moved.Deadline
				moved++
			}
			if r.impossible {
				impossible++
			}
			for _, i := range shown.Items {
				out.Dues = append(out.Dues, i.Due)
			}
			got.Rows = append(got.Rows, out)
		}
		if !ok || !reflect.DeepEqual(got, c.Want) {
			t.Fatalf("case %d\n got %s\nwant %s", n, text(got), text(c.Want))
		}
		// needed is enough, and a step less isn't.
		if f.needed > 0 {
			with := func(amount int64) bool {
				f, _ := checkFunding(c.Plans, Capacity{amount, c.Capacity.Currency}, &Rate{Som: c.Som}, c.Now, c.Payday)
				return f.fits
			}
			if !with(f.needed) || with(f.needed-roundTo(c.Capacity.Currency)) {
				t.Fatalf("case %d: %d is not the least that fits", n, f.needed)
			}
		}
	}
	if moved == 0 || impossible == 0 {
		t.Fatal("the cases don't cover plans that move or can't be paid for")
	}
}
