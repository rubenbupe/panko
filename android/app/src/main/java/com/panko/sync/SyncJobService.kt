package com.panko.sync

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import com.panko.appContainer
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Periodic background sync (hourly, with network) without Firebase (AR §7.2 adapted: the plan asked for WorkManager, but
 * it isn't among the dependencies and none are added; JobScheduler is the equivalent platform API).
 */
class SyncJobService : JobService() {
    private var job: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val container = applicationContext.appContainer
        if (!container.account.state.value.signedIn) return false
        job = container.appScope.launch {
            val error = runCatching { container.account.sync.syncAll() }.getOrElse { it.message }
            jobFinished(params, error != null)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        job?.cancel()
        return true
    }

    companion object {
        private const val JOB_ID = 4201

        /** Schedules (or keeps) the periodic `panko-sync` job. */
        fun schedule(context: Context) {
            val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
            // A pending job pointing at another class (the service moved packages) is replaced.
            if (scheduler.getPendingJob(JOB_ID)?.service?.className == SyncJobService::class.java.name) return
            val info = JobInfo.Builder(JOB_ID, ComponentName(context, SyncJobService::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(60 * 60 * 1000L)
                .setPersisted(false)
                .build()
            scheduler.schedule(info)
        }

        fun cancel(context: Context) {
            context.getSystemService(JobScheduler::class.java)?.cancel(JOB_ID)
        }
    }
}
