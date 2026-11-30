const saveButton = document.querySelector('.btn[data-push-save]');
const saveHintElement = document.getElementById('fl-push-save-hint');

const fileInputs = {
  googleServices: document.getElementById('fl-push-google-services-file'),
  serviceAccount: document.getElementById('fl-push-service-account-file'),
};

const fileInputsValidationMessageElements = {
  googleServices: document.getElementById('fl-push-google-services-validation'),
  serviceAccount: document.getElementById('fl-push-service-account-validation'),
};

const uploadTimestampElements = {
  googleServices: document.getElementById('fl-push-google-services-timestamp'),
  serviceAccount: document.getElementById('fl-push-service-account-timestamp'),
};

const renderTimestamps = ({ googleServicesTimestamp, serviceAccountTimestamp }) => {
  if (googleServicesTimestamp) {
    uploadTimestampElements.googleServices.innerHTML = new Date(googleServicesTimestamp).toLocaleString();
  }

  if (serviceAccountTimestamp) {
    uploadTimestampElements.serviceAccount.innerHTML = new Date(serviceAccountTimestamp).toLocaleString();
  }
}

let previousState = {};

const state = {
  isGoogleServicesFileValid: undefined,
  isServiceAccountFileValid: undefined,
  formData: {},
  googleServicesFile: null,

};

// called from interface.js after fetching the widget instance data
const onLoadPushNotificationData = (data) => {
  previousState = structuredClone(data);
  state.formData = data;
  renderTimestamps(previousState);
  updateSaveState();
}

const SAVE_HINT_MESSAGE = {
  GOOGLE_SERVICES_MISSING: 'Upload your google-services.json file (step 3) before saving.',
  SERVICE_ACCOUNT_MISSING: 'Upload your Firebase service account key (step 5) before saving.'
};

// submissions are global variables defined in interface.js and assigned asynchronously, so read them when needed
const getLoadedSubmissions = () => [
  window.appStoreSubmission,
  window.enterpriseSubmission
].filter(submission => submission && submission.data);

// apps saved before timestamps existed only have the firebase file on their submissions
const isGoogleServicesFileSaved = () => !!previousState.googleServicesTimestamp
  || getLoadedSubmissions().some(submission => submission.data['fl-store-firebase'] || submission.data['fl-ent-firebase']);

const isServiceAccountFileSaved = () => !!previousState.serviceAccountTimestamp || previousState.fcm === true;

// a file is ready if it was validated in this session, or was saved before and no invalid file replaced it
const isFileReady = (isValidInSession, isSaved) => isValidInSession === true || (isSaved && isValidInSession !== false);

const getSaveReadiness = () => ({
  googleServices: isFileReady(state.isGoogleServicesFileValid, isGoogleServicesFileSaved()),
  serviceAccount: isFileReady(state.isServiceAccountFileValid, isServiceAccountFileSaved())
});

// FCM needs both google-services.json and the service account key, so Save is only enabled when both are ready
const updateSaveState = () => {
  const { googleServices, serviceAccount } = getSaveReadiness();
  const canSave = googleServices && serviceAccount;

  if (canSave) saveButton.removeAttribute('disabled');
  else saveButton.setAttribute('disabled', true);

  if (!saveHintElement) return canSave;

  // only name the missing file when the other one is ready
  let hint = '';

  if (googleServices && !serviceAccount) hint = SAVE_HINT_MESSAGE.SERVICE_ACCOUNT_MISSING;
  if (!googleServices && serviceAccount) hint = SAVE_HINT_MESSAGE.GOOGLE_SERVICES_MISSING;

  saveHintElement.textContent = hint;
  saveHintElement.classList.toggle('hidden', !hint);

  return canSave;
};

const FILE_VALIDATION_MESSAGE = {
  SUCCESS: 'File is valid',
  ERROR: 'File is invalid',
};

const SERVICE_ACCUNT_FILE_VALIDATION_MESSAGE = {
  INVALID_JWT: 'Error: the private_key is not associated with the project',
  PERMISSION_DENIED: 'Error: the client does not have proper permission for the project',
  INVALID_GRANT: 'Error: the client_email associated with the project is not found',
  INVALID_PRIVATE_KEY: 'Error: the private_key is invalid',
}

// the API validates the key with a test send to a dummy token, so these errors mean Google accepted the key
const VALID_SERVICE_ACCOUNT_RESPONSE_MESSAGES = [
  'SenderId mismatch',
  'Requested entity was not found.',
  'NotRegistered'
];

const validateGoogleServicesFile = async (file) => {
  const fileReader = new FileReader();

  const validationMessageElement = fileInputsValidationMessageElements.googleServices;

  fileReader.addEventListener('load', () => {
    const fileContentJSON = JSON.parse(fileReader.result);
    state.isGoogleServicesFileValid = validateGoogleServicesSchema(fileContentJSON);

    const bundleIds = [...document.querySelectorAll('input[name*="bundleId"]')].map(input => input.value);
    
    if (!bundleIds.some(bundleId => fileContentJSON.client.some(client => client.client_info.android_client_info.package_name === bundleId))) {
      state.isGoogleServicesFileValid = false;
      validationMessageElement.innerHTML = 'Error: the package name in the file does not match the bundle ID';
    } else {
      validationMessageElement.innerHTML = state.isGoogleServicesFileValid 
      ? FILE_VALIDATION_MESSAGE.SUCCESS
      : FILE_VALIDATION_MESSAGE.ERROR;
    }

    validationMessageElement.classList.toggle('text-danger', !state.isGoogleServicesFileValid );
    validationMessageElement.classList.toggle('text-success', state.isGoogleServicesFileValid );

    if (state.isGoogleServicesFileValid) {
      state.googleServicesFile = file;
      state.formData.googleServicesTimestamp = new Date().getTime();
    }

    updateSaveState();
  });

  fileReader.readAsText(file);
};

fileInputs.googleServices.addEventListener('change', (event) => {
  const file = event.target.files[0];
  if (!file) return;
  validateGoogleServicesFile(file);
});

const validateServiceAccountFile = async (file) => {
  const fileReader = new FileReader();

  const validationMessageElement = fileInputsValidationMessageElements.serviceAccount;

  fileReader.addEventListener('load', async () => {
    const fileContentJSON = JSON.parse(fileReader.result);
    const { client_email, project_id, private_key } = fileContentJSON;

    if (!client_email || !project_id || !private_key) {
      state.isServiceAccountFileValid = false;
      validationMessageElement.innerHTML = FILE_VALIDATION_MESSAGE.ERROR;
      validationMessageElement.classList.toggle('text-danger', !state.isServiceAccountFileValid );
      updateSaveState();

      return;
    }

    const response = await fetch(
      `/v1/apps/${Fliplet.Env.get('appId')}/notifications/validate-fcm-config`, 
      { 
        method: 'POST', 
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ client_email, project_id, private_key} )
      }
    );
    const { message } = await response.json();

    let errorMessage = null;

    if (message.includes('Permission denied on resource project')) {
      errorMessage = SERVICE_ACCUNT_FILE_VALIDATION_MESSAGE.PERMISSION_DENIED;
    }

    if (message.includes('Invalid JWT')) {
      errorMessage = SERVICE_ACCUNT_FILE_VALIDATION_MESSAGE.INVALID_JWT;
    }

    if (message.includes('Invalid grant')) {
      errorMessage = SERVICE_ACCUNT_FILE_VALIDATION_MESSAGE.INVALID_GRANT;
    }

    if (message.includes('PEM routines:')) {
      errorMessage = SERVICE_ACCUNT_FILE_VALIDATION_MESSAGE.INVALID_PRIVATE_KEY;
    }

    state.isServiceAccountFileValid = !errorMessage && VALID_SERVICE_ACCOUNT_RESPONSE_MESSAGES.includes(message);

    validationMessageElement.innerHTML = state.isServiceAccountFileValid
      ? FILE_VALIDATION_MESSAGE.SUCCESS
      : errorMessage || FILE_VALIDATION_MESSAGE.ERROR;

    validationMessageElement.classList.toggle('text-danger', !state.isServiceAccountFileValid );
    validationMessageElement.classList.toggle('text-success', state.isServiceAccountFileValid );

    if (state.isServiceAccountFileValid) {
      state.formData = {
        ...state.formData,
        client_email,
        project_id,
        private_key,
        serviceAccountTimestamp: new Date().getTime()
      }
    }

    updateSaveState();
  });

  fileReader.readAsText(file);
}

fileInputs.serviceAccount.addEventListener('change', (event) => {
  const file = event.target.files[0];
  if (!file) return;
  validateServiceAccountFile(file);
});

const uploadFirebaseFileToStorage = async (formData) => {
  const file = await Fliplet.Media.Files.upload({
    data: formData,
    appId: Fliplet.Env.get('appId')
  });
  
  // use the file in both submissions; submissions are global variables defined in interface.js
  appStoreSubmission.data['fl-store-firebase'] = file;
  enterpriseSubmission.data['fl-ent-firebase'] = file;

  await Promise.all([
    // save method is defined in interface.js
    save('appStore', appStoreSubmission),
    save('enterprise', enterpriseSubmission)
  ])
}

const uploadFirebaseFileToSubmission = (submission, formData) =>
  Fliplet.API.request({
    method: 'PUT',
    url: `v1/organizations/${Fliplet.Env.get('organizationId')}/credentials/submission-${submission.id}?fileName=firebase`,
    data: formData,
    contentType: false,
    processData: false
  });

const saveWidgetInstanceData = async () => {
  await Fliplet.API.request({
    method: 'PUT',
    url: `v1/widget-instances/com.fliplet.push-notifications?appId=${Fliplet.Env.get('appId')}`,
    data: {
      ...state.formData,
      fcm: true,
      gcm: false,
    },
  });
}

const savePushData = async () => {
  // Save is a div, so clicks still fire while it is disabled
  if (!updateSaveState()) return;

  const googleServicesFileChanged = previousState.googleServicesTimestamp !== state.formData.googleServicesTimestamp;
  const serviceAccountFileChanged = previousState.serviceAccountTimestamp !== state.formData.serviceAccountTimestamp;

  if (!googleServicesFileChanged && !serviceAccountFileChanged) {
    return;
  }

  const formData = new FormData();
  formData.append('firebase', state.googleServicesFile);

  await Promise.all([
    ...(googleServicesFileChanged ? [
      uploadFirebaseFileToStorage(formData),
      uploadFirebaseFileToSubmission(appStoreSubmission, formData), 
      uploadFirebaseFileToSubmission(enterpriseSubmission, formData), 
    ] : []),
    saveWidgetInstanceData(),
  ]);

  
  renderTimestamps(state.formData);
}

saveButton.addEventListener('click', savePushData);