package analytics

import "time"

type Bucket struct {
	Date     string `json:"date"`
	Category string `json:"category"`
	Total
}
type Turnover struct {
	Items []Bucket `json:"items"`
}
type Hour struct {
	Day  string `json:"day"`
	Hour uint8  `json:"hour"`
	Bids uint64 `json:"bids"`
	Lots uint64 `json:"lots"`
}
type Frequency struct {
	Bids uint64 `json:"bids"`
	Lots uint64 `json:"lots"`
}
type Buyer struct {
	Lots  uint64 `json:"lots"`
	Hours []Hour `json:"hours"`
}
type Seller struct {
	Bids         uint64      `json:"bids"`
	Lots         uint64      `json:"lots"`
	Participants uint64      `json:"participants"`
	ExtendedLots uint64      `json:"extendedLots"`
	Near         uint64      `json:"nearDeadline"`
	Known        uint64      `json:"known"`
	Missing      uint64      `json:"missing"`
	Percent      *float64    `json:"nearDeadlinePercent"`
	Distribution []Frequency `json:"distribution"`
}
type Activity struct {
	Buyer  Buyer  `json:"buyer"`
	Seller Seller `json:"seller"`
}
type Price struct {
	Ordinal uint64    `json:"ordinal"`
	Amount  string    `json:"amountMinor"`
	At      time.Time `json:"acceptedAt"`
	EndsAt  time.Time `json:"endsAt"`
}
type History struct {
	Items      []Price `json:"items"`
	NextCursor *string `json:"nextCursor"`
}
