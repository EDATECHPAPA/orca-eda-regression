import { defineCheck } from 'orca/testing'
export default defineCheck({ fresh: {}, populated: { storage: { runs: [{name:'timing',kind:'timing',status:'fail',finished:false,errors:0,fatals:0,warnings:0,failures:[],wns:-0.2,tns:-1,endpoints:2,path:'A → B'}] } } })
