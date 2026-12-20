package edcatsnet

import (
	"errors"
	"os"
	"path/filepath"
)

// logpolicy.LogsDir checks TS_LOGS_DIR first, but only accepts an existing directory.
func prepareLogDir(stateDir string) error {
	dir := filepath.Join(stateDir, "tsnet-logs")
	if !filepath.IsAbs(stateDir) || os.MkdirAll(dir, 0700) != nil {
		return errors.New("cannot create private tsnet log directory")
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() {
		return errors.New("invalid private tsnet log directory")
	}
	f, err := os.CreateTemp(dir, ".probe-")
	if err != nil {
		return errors.New("private tsnet log directory is not writable")
	}
	_, writeErr := f.Write([]byte{0})
	closeErr := f.Close()
	removeErr := os.Remove(f.Name())
	if writeErr != nil || closeErr != nil || removeErr != nil {
		return errors.New("private tsnet log storage check failed")
	}
	return os.Setenv("TS_LOGS_DIR", dir)
}
