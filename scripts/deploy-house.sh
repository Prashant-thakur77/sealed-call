#!/usr/bin/env bash
# Runs the house bots on AWS Lambda, started once a minute. Keys come from keys/ and are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
NAME=sealedcall-house REGION=${AWS_REGION:-us-east-1} ENVFILE=$(mktemp); trap 'rm -f "$ENVFILE"' EXIT
export AWS_PAGER="" AWS_DEFAULT_REGION=$REGION
npx esbuild house/lambda.ts --bundle --platform=node --target=node22 --format=cjs --outfile=target/house/index.js --log-level=error
(cd target/house && rm -f house.zip && zip -q house.zip index.js)
if aws lambda get-function --function-name $NAME >/dev/null 2>&1; then
  aws lambda update-function-code --function-name $NAME --zip-file fileb://target/house/house.zip --query LastModified --output text; exit 0
fi
node -e '
const fs=require("fs"),k={};for(const n of ["momentum","contrarian","coinflip","fan-a","fan-b"])k[n]=JSON.parse(fs.readFileSync(`keys/house-${n}.json`));
fs.writeFileSync(process.argv[1],JSON.stringify({Variables:{HOUSE_KEYS:JSON.stringify(k),PRESENCE_URL:"https://sealedcall.prashantthakur.dev/api/here"}}))' "$ENVFILE"
ROLE=$(aws iam create-role --role-name $NAME --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --query Role.Arn --output text 2>/dev/null || aws iam get-role --role-name $NAME --query Role.Arn --output text)
aws iam attach-role-policy --role-name $NAME --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole; sleep 10
FN=$(aws lambda create-function --function-name $NAME --runtime nodejs22.x --handler index.handler --role "$ROLE" --timeout 58 --memory-size 256 --zip-file fileb://target/house/house.zip --environment "file://$ENVFILE" --query FunctionArn --output text)
aws logs create-log-group --log-group-name /aws/lambda/$NAME 2>/dev/null || true; aws logs put-retention-policy --log-group-name /aws/lambda/$NAME --retention-in-days 7
RULE=$(aws events put-rule --name $NAME --schedule-expression "rate(1 minute)" --query RuleArn --output text)
aws lambda add-permission --function-name $NAME --statement-id events --action lambda:InvokeFunction --principal events.amazonaws.com --source-arn "$RULE" >/dev/null
aws lambda put-function-event-invoke-config --function-name $NAME --maximum-retry-attempts 0 >/dev/null
aws events put-targets --rule $NAME --targets "Id=1,Arn=$FN" --query FailedEntryCount --output text
echo "house bots are running"
