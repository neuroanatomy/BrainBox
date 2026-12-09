/* global loggedUser */
import 'nwl-components/dist/style.css';
import { Button, DamagedProjects, Footer, Header, Table, Wrapper, fetchJSON, formatDate, postJSON } from 'nwl-components';
import { computed, createApp, onMounted, ref } from 'vue';
import config from '../nwl-components-config';

const mriLink = (source) => '/mri?url=' + encodeURIComponent(source);

const AdminPage = {
  template: '#template',
  delimiters: ['[[', ']]'],
  // eslint-disable-next-line max-statements
  setup() {
    const orphans = ref([]);
    const orphansLoading = ref(false);
    const orphansError = ref('');
    const orphansResult = ref('');
    const expanded = ref({});

    const mriURL = ref(new URLSearchParams(window.location.search).get('url') || '');
    const mri = ref(null);
    const mriLoading = ref(false);
    const mriError = ref('');
    const mriResult = ref('');
    const selectedVolume = ref([]);
    const selectedText = ref([]);
    const selectProject = ref('');

    const downloadLimits = ref({ anonymous: '', user: '', cloud: '' });
    const downloadLimitsError = ref('');
    const downloadLimitsResult = ref('');

    const message = ref('');
    const serverResult = ref('');

    const loadOrphans = async () => {
      orphansLoading.value = true;
      orphansError.value = '';
      try {
        orphans.value = (await fetchJSON('/admin/json/orphans')).list;
      } catch (err) {
        orphansError.value = err.message;
      }
      orphansLoading.value = false;
    };

    const loadMRI = async () => {
      mriLoading.value = true;
      mriError.value = '';
      mriResult.value = '';
      selectedVolume.value = [];
      selectedText.value = [];
      try {
        mri.value = await fetchJSON('/admin/json/mri?url=' + encodeURIComponent(mriURL.value));
        const url = new URL(window.location.href);
        url.searchParams.set('url', mriURL.value);
        window.history.replaceState(null, '', url);
      } catch (err) {
        mri.value = null;
        mriError.value = err.message;
      }
      mriLoading.value = false;
    };

    const inspect = (source) => {
      mriURL.value = source;
      loadMRI();
      document.getElementById('mri').scrollIntoView();
    };

    const toggle = (project) => {
      expanded.value = { ...expanded.value, [project]: !expanded.value[project] };
    };

    // Projects of the volume annotations of the MRI, with how many annotations each
    const volumeProjects = computed(() => {
      const counts = new Map();
      for (const a of (mri.value ? mri.value.volume : [])) {
        const key = a.project || '';
        counts.set(key, (counts.get(key) || 0) + 1);
      }

      return [...counts.entries()].map(([key, count]) => ({ key: key === '' ? '\u0000' : key, label: key || '(none)', count }));
    });

    const selectByProject = () => {
      const project = selectProject.value === '\u0000' ? '' : selectProject.value;
      const files = mri.value.volume.filter((a) => (a.project || '') === project).map((a) => a.filename);
      selectedVolume.value = [...new Set([...selectedVolume.value, ...files])];
      selectProject.value = '';
    };

    const removeSelected = async () => {
      const nv = selectedVolume.value.length;
      const nt = selectedText.value.length;
      // eslint-disable-next-line no-alert
      if (!window.confirm(`Remove ${nv} volume and ${nt} text annotation(s) from ${mri.value.name || mri.value.source}?`)) {
        return;
      }
      try {
        const { removed } = await postJSON('/admin/json/mri/remove-annotations', {
          url: mri.value.source,
          volume: selectedVolume.value,
          text: selectedText.value
        });
        await loadMRI();
        mriResult.value = `Removed ${removed.volume.length} volume and ${removed.text.length} text annotation(s).`;
      } catch (err) {
        mriError.value = err.message;
      }
    };

    const removeOrphans = async (o) => {
      // eslint-disable-next-line no-alert
      if (!window.confirm(`Remove all the annotations of project "${o.project}" from ${o.mris.length} MRI(s)?`)) {
        return;
      }
      orphansResult.value = '';
      try {
        const { removed, skipped } = await postJSON('/admin/json/orphans/remove', { project: o.project });
        orphansResult.value = `"${o.project}": cleaned ${removed.length} MRI(s).`
          + (skipped.length ? ` Skipped ${skipped.length} MRI(s) open by someone: ${skipped.join(', ')}` : '');
        await loadOrphans();
      } catch (err) {
        orphansError.value = err.message;
      }
    };

    const loadDownloadLimits = async () => {
      try {
        downloadLimits.value = (await fetchJSON('/admin/json/download-limits')).limits;
      } catch (err) {
        downloadLimitsError.value = err.message;
      }
    };

    const saveDownloadLimits = async () => {
      downloadLimitsError.value = '';
      downloadLimitsResult.value = '';
      // an empty box is sent as text, which the server refuses
      const toNumber = (value) => (String(value).trim() === '' ? value : Number(value));
      try {
        const { limits } = await postJSON('/admin/json/download-limits', {
          anonymous: toNumber(downloadLimits.value.anonymous),
          user: toNumber(downloadLimits.value.user),
          cloud: toNumber(downloadLimits.value.cloud)
        });
        downloadLimits.value = limits;
        downloadLimitsResult.value = 'Saved: in force now, and kept when the server restarts.';
      } catch (err) {
        downloadLimitsError.value = err.message;
      }
    };

    const broadcast = async () => {
      try {
        serverResult.value = (await postJSON('/admin/broadcast-message', { msg: message.value })).msg;
        message.value = '';
      } catch (err) {
        serverResult.value = err.message;
      }
    };

    const saveAll = async () => {
      try {
        serverResult.value = (await postJSON('/admin/save-all-atlases', {})).msg;
      } catch (err) {
        serverResult.value = err.message;
      }
    };

    onMounted(() => {
      loadOrphans();
      loadDownloadLimits();
      if (mriURL.value) { loadMRI(); }
    });

    return {
      orphans,
      orphansLoading,
      orphansError,
      orphansResult,
      expanded,
      mriURL,
      mri,
      mriLoading,
      mriError,
      mriResult,
      selectedVolume,
      selectedText,
      selectProject,
      volumeProjects,
      downloadLimits,
      downloadLimitsError,
      downloadLimitsResult,
      saveDownloadLimits,
      message,
      serverResult,
      loadOrphans,
      loadMRI,
      inspect,
      toggle,
      selectByProject,
      removeSelected,
      removeOrphans,
      broadcast,
      saveAll,
      mriLink,
      formatDate
    };
  }
};

const app = createApp(AdminPage);
app.component('Wrapper', Wrapper);
app.component('Header', Header);
app.component('Footer', Footer);
app.component('Table', Table);
app.component('Button', Button);
// the damaged projects section (nwl-components 3.7.0): no time, no undo
app.component('DamagedProjects', DamagedProjects);
app.provide('config', config);
app.provide('user', loggedUser);

app.mount('#app');
