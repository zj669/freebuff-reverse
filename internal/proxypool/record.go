package proxypool

type Record struct {
	ID        string
	Name      string
	ProxyURL  string
	Scheme    string
	Host      string
	Port      int
	Username  string
	IsActive  bool
	Notes     string
	CreatedAt int64
	UpdatedAt int64
}

func (r *Record) RedactedURL() string {
	if r == nil {
		return ""
	}
	return RedactProxyURL(r.ProxyURL)
}
