package proxypool

import (
	"database/sql"
	"errors"
	"fmt"
	"time"

	"freebuff-reverse/internal/idgen"
)

var ErrNotFound = errors.New("proxypool: not found")

type Repo struct {
	db *sql.DB
}

func NewRepo(db *sql.DB) *Repo { return &Repo{db: db} }

const proxyColumns = `id, name, proxy_url_enc, scheme, host, port, username, is_active, notes, created_at, updated_at`

func (r *Repo) List() ([]*Record, error) {
	rows, err := r.db.Query(`SELECT ` + proxyColumns + ` FROM proxy_entries ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanProxyRows(rows)
}

func (r *Repo) Get(id string) (*Record, error) {
	row := r.db.QueryRow(`SELECT `+proxyColumns+` FROM proxy_entries WHERE id = ?`, id)
	rec, err := scanProxyRow(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return rec, err
}

func (r *Repo) Create(rec *Record) error {
	if rec == nil {
		return fmt.Errorf("proxypool: nil record")
	}
	if rec.ID == "" {
		rec.ID = idgen.New()
	}
	if err := normalizeRecord(rec); err != nil {
		return err
	}
	now := time.Now().Unix()
	rec.CreatedAt = now
	rec.UpdatedAt = now
	_, err := r.db.Exec(
		`INSERT INTO proxy_entries (`+proxyColumns+`) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
		rec.ID, rec.Name, rec.ProxyURL, rec.Scheme, rec.Host, nullPort(rec.Port), rec.Username,
		boolInt(rec.IsActive), rec.Notes, rec.CreatedAt, rec.UpdatedAt,
	)
	return err
}

func (r *Repo) Update(rec *Record) error {
	if rec == nil || rec.ID == "" {
		return fmt.Errorf("proxypool: update without id")
	}
	if err := normalizeRecord(rec); err != nil {
		return err
	}
	rec.UpdatedAt = time.Now().Unix()
	res, err := r.db.Exec(
		`UPDATE proxy_entries SET name = ?, proxy_url_enc = ?, scheme = ?, host = ?, port = ?, username = ?, is_active = ?, notes = ?, updated_at = ? WHERE id = ?`,
		rec.Name, rec.ProxyURL, rec.Scheme, rec.Host, nullPort(rec.Port), rec.Username,
		boolInt(rec.IsActive), rec.Notes, rec.UpdatedAt, rec.ID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *Repo) Delete(id string) error {
	res, err := r.db.Exec(`DELETE FROM proxy_entries WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func normalizeRecord(rec *Record) error {
	normalized, err := NormalizeProxyURL(rec.ProxyURL)
	if err != nil {
		return err
	}
	rec.ProxyURL = normalized.URL
	rec.Scheme = normalized.Scheme
	rec.Host = normalized.Host
	rec.Port = normalized.Port
	rec.Username = normalized.Username
	if rec.Name == "" {
		rec.Name = DefaultName(rec.ProxyURL)
	}
	return nil
}

func scanProxyRows(rows *sql.Rows) ([]*Record, error) {
	var out []*Record
	for rows.Next() {
		rec, err := scanProxyRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, rows.Err()
}

type proxyRowScanner interface {
	Scan(dest ...any) error
}

func scanProxyRow(s proxyRowScanner) (*Record, error) {
	rec := &Record{}
	var port sql.NullInt64
	var username sql.NullString
	var notes sql.NullString
	var active int
	if err := s.Scan(
		&rec.ID, &rec.Name, &rec.ProxyURL, &rec.Scheme, &rec.Host, &port, &username,
		&active, &notes, &rec.CreatedAt, &rec.UpdatedAt,
	); err != nil {
		return nil, err
	}
	rec.Port = int(port.Int64)
	rec.Username = username.String
	rec.IsActive = active != 0
	rec.Notes = notes.String
	return rec, nil
}

func nullPort(port int) sql.NullInt64 {
	if port <= 0 {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: int64(port), Valid: true}
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}
