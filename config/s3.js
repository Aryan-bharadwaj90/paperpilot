const {S3Client} = require("@aws-sdk/client-s3");

const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  ...(process.env.AWS_ENDPOINT_URL_S3 && {
    endpoint: process.env.AWS_ENDPOINT_URL_S3,
    forcePathStyle: true
  })
});

module.exports = s3Client;
