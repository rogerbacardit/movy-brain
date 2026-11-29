/* Schwung Manager's web bridge (schwungRemote.setParam/getParam ->
 * schwung-manager/shmparams.go) talks to /dev/shm/schwung-param, a
 * shadow_param_t that the shim normally services. Standalone has no shim, so
 * this thread does: a 5 ms poll that answers type 1 (set) and 2 (get) through
 * the engine param queue. It never runs on the audio thread. */
#ifndef MH_WEBPARAM_H
#define MH_WEBPARAM_H

void webparam_start(void);
void webparam_stop(void);

#endif
